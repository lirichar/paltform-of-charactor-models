(function () {
  const API_BASE = window.location.protocol === "file:" ? "http://localhost:5178" : "";
  const TOKEN_KEY = "ai-platform-token";
  const REFRESH_KEY = "ai-platform-refresh";

  const poseNames = { stand: "标准奶娃", walk: "动态奶娃", action: "主题动作", sit: "坐姿奶娃", custom: "自定义奶娃" };
  const viewModeNames = { multi: "多图特征融合", single: "单图特征提取", auto: "自动识别" };
  const providerNames = { doubao: "豆包图像生成", gpt: "GPT Image", nanobanana: "Nano Banana" };
  const POLL_INTERVAL = 5000;

  const state = {
    page: "pose",
    pose: "stand",
    user: null,
    assets: [],
    uploads: { pose: [], naiwa: [], video: [], model: [] },
    selectedAssets: { video: [], model: [] },
    pollingTimers: {},
    theme: null
  };

  boot();

  function boot() {
    loadTheme().finally(() => {
      // Check for existing auth
      const token = localStorage.getItem(TOKEN_KEY);
      if (token) {
        tryRestoreSession(token);
      } else {
        showAuthPage();
      }
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // THEME
  // ═══════════════════════════════════════════════════════════════════

  async function loadTheme() {
    try {
      const resp = await fetch(`${API_BASE}/api/theme`);
      if (!resp.ok) return;
      const data = await resp.json();
      state.theme = data.theme || null;
      applyTheme(state.theme);
    } catch { /* keep defaults */ }
  }

  function applyTheme(theme) {
    if (!theme) return;
    const colors = theme.colors || {};
    const root = document.documentElement;
    const cssMap = {
      background: "--bg",
      panel: "--panel",
      ink: "--ink",
      muted: "--muted",
      line: "--line",
      brand: "--brand",
      brandDark: "--brand-dark",
      brandSoft: "--brand-soft",
      sidebar: "--sidebar-bg",
      authGradientStart: "--auth-gradient-start",
      authGradientEnd: "--auth-gradient-end"
    };
    Object.entries(cssMap).forEach(([key, cssVar]) => { if (colors[key]) root.style.setProperty(cssVar, colors[key]); });

    const brand = theme.brand || {};
    document.querySelectorAll("[data-theme-text='brand.name']").forEach((el) => { el.textContent = brand.name || "奶娃 AI 定制平台"; });
    document.querySelectorAll("[data-theme-text='brand.subtitle']").forEach((el) => { el.textContent = brand.subtitle || "奶娃图片、视频、3D 模型资产工作台"; });
    document.querySelectorAll("[data-theme-text='brand.mark']").forEach((el) => { el.textContent = brand.mark || "AI"; });
    const heroTitle = document.querySelector("[data-theme-text='brand.heroTitle']");
    if (heroTitle) heroTitle.textContent = brand.heroTitle || "奶娃角色图片生成";
    const heroDescription = document.querySelector("[data-theme-text='brand.heroDescription']");
    if (heroDescription) heroDescription.textContent = brand.heroDescription || "上传角色图片和对应的奶娃参考图，生成带有角色外观特征、服饰元素和身份气质的奶娃图片。";
    document.querySelectorAll(".auth-page").forEach((el) => { if (brand.homepageImage) el.style.setProperty("--homepage-image", `url('${cssUrl(brand.homepageImage)}')`); });
    applyGenerationDefaults(theme.generation || {});
  }

  function applyGenerationDefaults(generation) {
    const image = generation.image || {};
    setSelectValue("poseProvider", image.provider);
    setSelectValue("poseViewMode", image.viewMode);
    setTextareaValue("posePrompt", image.prompt);
    if (image.pose) {
      state.pose = image.pose;
      const group = document.getElementById("poseOptions");
      group?.querySelectorAll(".option").forEach((item) => item.classList.toggle("active", item.dataset.value === image.pose));
    }

    const video = generation.video || {};
    setSelectValue("videoRatio", video.ratio);
    setSelectValue("videoDuration", String(video.duration || ""));
    setSelectValue("videoMotion", video.motion);
    setSelectValue("videoCamera", video.camera);
    setTextareaValue("videoPrompt", video.prompt);

    const model = generation.model || {};
    setSelectValue("modelProvider", model.provider);
    setSelectValue("modelFormat", model.format);
    setSelectValue("modelQuality", model.quality);
    setSelectValue("modelTexture", model.texture);
    setTextareaValue("modelPrompt", model.prompt);
  }

  function setSelectValue(id, value) {
    const el = document.getElementById(id);
    if (el && value && Array.from(el.options).some((opt) => opt.value === value)) el.value = value;
  }

  function setTextareaValue(id, value) {
    const el = document.getElementById(id);
    if (el && value && !el.value) el.value = value;
  }

  function cssUrl(value) { return String(value || "").replace(/'/g, "\\'").replace(/\)/g, "\\)"); }

  // ═══════════════════════════════════════════════════════════════════
  // AUTH
  // ═══════════════════════════════════════════════════════════════════

  async function tryRestoreSession(token) {
    try {
      const response = await apiFetch("/api/auth/profile");
      if (!response.ok) throw new Error("Session expired");
      const data = await response.json();
      state.user = data.user;
      enterApp();
    } catch {
      // Try refresh
      const refreshToken = localStorage.getItem(REFRESH_KEY);
      if (refreshToken) {
        try {
          const resp = await fetch(`${API_BASE}/api/auth/refresh`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken })
          });
          if (resp.ok) {
            const tokens = await resp.json();
            localStorage.setItem(TOKEN_KEY, tokens.accessToken);
            localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
            const profileResp = await apiFetch("/api/auth/profile");
            const profileData = await profileResp.json();
            state.user = profileData.user;
            enterApp();
            return;
          }
        } catch { /* fall through */ }
      }
      logout();
    }
  }

  function showAuthPage() {
    document.getElementById("app-shell").style.display = "none";
    document.getElementById("auth-page").style.display = "flex";
    bindAuthForms();
  }

  function enterApp() {
    document.getElementById("auth-page").style.display = "none";
    document.getElementById("app-shell").style.display = "grid";
    updateUserUI();
    // Show admin link for admins
    if (state.user?.role === "admin") {
      const adminLink = document.getElementById("admin-link");
      if (adminLink) adminLink.style.display = "block";
      const adminNavLink = document.getElementById("admin-nav-link");
      if (adminNavLink) adminNavLink.style.display = "flex";
    }
    bindNavigation();
    bindOptionGroup("poseOptions", (v) => { state.pose = v; });
    bindUpload("poseFiles", "poseThumbs", "pose");
    bindUpload("naiwaFiles", "naiwaThumbs", "naiwa");
    bindUpload("videoFiles", "videoThumbs", "video");
    bindUpload("modelFiles", "modelThumbs", "model");
    bindDropzones();
    bindActions();
    applyGenerationDefaults(state.theme?.generation || {});
    loadAssets();
    renderAssets();
    renderPipeline("idle");
  }

  function bindAuthForms() {
    const loginForm = document.getElementById("login-form");
    const registerForm = document.getElementById("register-form");
    const showRegister = document.getElementById("show-register");
    const showLogin = document.getElementById("show-login");

    if (showRegister) showRegister.addEventListener("click", (e) => { e.preventDefault(); loginForm.style.display = "none"; registerForm.style.display = "block"; });
    if (showLogin) showLogin.addEventListener("click", (e) => { e.preventDefault(); registerForm.style.display = "none"; loginForm.style.display = "block"; });

    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("login-email").value.trim();
      const password = document.getElementById("login-password").value;
      if (!email || !password) return showToast("请输入邮箱和密码");

      try {
        const resp = await fetch(`${API_BASE}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password })
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || "登录失败");
        localStorage.setItem(TOKEN_KEY, data.accessToken);
        localStorage.setItem(REFRESH_KEY, data.refreshToken);
        state.user = data.user;
        showToast(`欢迎回来，${state.user.displayName}！`);
        enterApp();
      } catch (err) {
        showToast(err.message);
      }
    });

    registerForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("register-email").value.trim();
      const password = document.getElementById("register-password").value;
      const displayName = document.getElementById("register-name").value.trim();
      if (!email || !password) return showToast("请输入邮箱和密码");

      try {
        const resp = await fetch(`${API_BASE}/api/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, displayName })
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || "注册失败");
        localStorage.setItem(TOKEN_KEY, data.accessToken);
        localStorage.setItem(REFRESH_KEY, data.refreshToken);
        state.user = data.user;
        showToast(`注册成功！赠送 10 积分，欢迎使用！`);
        enterApp();
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  function logout() {
    const refreshToken = localStorage.getItem(REFRESH_KEY);
    if (refreshToken) {
      apiFetch("/api/auth/logout", { method: "POST", body: JSON.stringify({ refreshToken }) }).catch(() => {});
    }
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    state.user = null;
    state.assets = [];
    showAuthPage();
  }

  function updateUserUI() {
    if (!state.user) return;
    const el = document.getElementById("user-info");
    if (el) el.textContent = `${state.user.displayName} · ${state.user.credits} 积分`;
  }

  // ═══════════════════════════════════════════════════════════════════
  // API HELPER (auto JWT)
  // ═══════════════════════════════════════════════════════════════════

  async function apiFetch(path, options = {}) {
    const token = localStorage.getItem(TOKEN_KEY);
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`${API_BASE}${path}`, { ...options, headers });

    if (response.status === 401) {
      // Try refresh
      const refreshToken = localStorage.getItem(REFRESH_KEY);
      if (refreshToken) {
        try {
          const refreshResp = await fetch(`${API_BASE}/api/auth/refresh`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken })
          });
          if (refreshResp.ok) {
            const tokens = await refreshResp.json();
            localStorage.setItem(TOKEN_KEY, tokens.accessToken);
            localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
            headers.Authorization = `Bearer ${tokens.accessToken}`;
            return fetch(`${API_BASE}${path}`, { ...options, headers });
          }
        } catch { /* fall through */ }
      }
      logout();
      throw new Error("登录已过期，请重新登录");
    }

    return response;
  }

  // ═══════════════════════════════════════════════════════════════════
  // NAVIGATION & BINDING
  // ═══════════════════════════════════════════════════════════════════

  function bindNavigation() {
    document.querySelectorAll(".nav-item").forEach((button) => {
      button.addEventListener("click", () => setPage(button.dataset.page));
    });
    const logoutBtn = document.getElementById("logout-btn");
    if (logoutBtn) logoutBtn.addEventListener("click", () => { logout(); showToast("已退出登录"); });
  }

  function setPage(page) {
    state.page = page;
    document.querySelectorAll(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
    document.querySelectorAll(".page").forEach((section) => section.classList.toggle("active", section.id === `page-${page}`));
    if (page === "assets") loadAssets();
    if (page === "credits") loadCreditsPage();
  }

  function bindOptionGroup(id, onChange) {
    const group = document.getElementById(id);
    if (!group) return;
    group.addEventListener("click", (event) => {
      const button = event.target.closest(".option");
      if (!button) return;
      group.querySelectorAll(".option").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      onChange(button.dataset.value);
    });
  }

  function bindUpload(inputId, targetId, bucket) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.addEventListener("change", () => { setUploads(bucket, Array.from(input.files || []), targetId); });
  }

  function bindDropzones() {
    document.querySelectorAll(".dropzone").forEach((zone) => {
      const bucket = zone.dataset.dropzone;
      const input = zone.querySelector("input");
      if (!input) return;
      const targetId = `${bucket}Thumbs`;
      zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("is-dragging"); });
      zone.addEventListener("dragleave", () => zone.classList.remove("is-dragging"));
      zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("is-dragging"); const files = Array.from(e.dataTransfer.files || []).filter((f) => f.type.startsWith("image/")); input.files = createFileList(files); setUploads(bucket, files, targetId); });
    });
  }

  function bindActions() {
    document.getElementById("generatePose")?.addEventListener("click", generatePose);
    document.getElementById("generateVideo")?.addEventListener("click", generateVideo);
    document.getElementById("generateModel")?.addEventListener("click", generateModel);
    document.getElementById("clearPose")?.addEventListener("click", clearPose);
    document.getElementById("loadDemoPose")?.addEventListener("click", loadDemoPose);
    // createDemoAssets button removed in platform mode
    document.getElementById("assetFilter")?.addEventListener("change", renderAssets);
    document.querySelectorAll("[data-open-assets]").forEach((button) => {
      button.addEventListener("click", () => { document.getElementById("assetFilter").value = button.dataset.openAssets; setPage("assets"); renderAssets(); });
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // GENERATE
  // ═══════════════════════════════════════════════════════════════════

  async function generatePose() {
    if (!state.uploads.pose.length) return showToast("请先上传角色图片");
    if (!state.uploads.naiwa.length) return showToast("请上传对应的奶娃参考图片");
    const button = document.getElementById("generatePose");
    const status = document.getElementById("poseStatus");
    setBusy(button, true, "生成中...");
    status.textContent = "生成中";

    try {
      const characterAssetIds = await uploadFiles(state.uploads.pose, "角色图片");
      const naiwaAssetIds = await uploadFiles(state.uploads.naiwa, "奶娃参考图");
      const defaultPrompt = "根据角色图片提取五官、发型、服饰、配色和标志性特征，并融合到对应奶娃参考图的比例、风格和材质中，生成带有角色特征的奶娃图片。";
      const resp = await apiFetch("/api/generate/pose-image", {
        method: "POST",
        body: JSON.stringify({
          provider: valueOf("poseProvider"),
          viewMode: valueOf("poseViewMode"),
          pose: state.pose,
          prompt: valueOf("posePrompt") || defaultPrompt,
          assetIds: [...characterAssetIds, ...naiwaAssetIds],
          characterAssetIds,
          naiwaAssetIds,
          workflow: "naiwa-character-transfer"
        })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "生成失败");

      state.assets.unshift(data.asset);
      if (data.asset.cost || data.balance !== undefined) refreshBalance();
      renderGenerated("posePreview", data.asset);
      status.textContent = "已完成";
      showToast("奶娃图片已生成！请从资产库选择它继续制作视频或 3D 模型。");
    } catch (err) {
      status.textContent = "失败";
      showToast(`生成失败：${err.message}`);
    } finally {
      setBusy(button, false, "生成奶娃图片（1 积分）");
    }
  }

  async function generateVideo() {
    const button = document.getElementById("generateVideo");
    const status = document.getElementById("videoStatus");
    setBusy(button, true, "提交中...");
    status.textContent = "生成中";

    try {
      const allIds = state.selectedAssets.video;
      if (!allIds.length) throw new Error("请先从资产库选择奶娃图片作为视频素材");

      const resp = await apiFetch("/api/generate/video", { method: "POST", body: JSON.stringify({ assetIds: allIds, ratio: valueOf("videoRatio"), duration: valueOf("videoDuration"), motion: valueOf("videoMotion"), camera: valueOf("videoCamera"), prompt: valueOf("videoPrompt") }) });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "生成失败");

      state.assets.unshift(data.asset);
      refreshBalance();
      renderGenerated("videoPreview", data.asset);

      if (data.asset.jobId) {
        status.textContent = "处理中";
        startPolling(data.asset.jobId, data.asset.id, "video");
        showToast("视频任务已提交，正在生成中...");
      } else {
        status.textContent = "已完成";
        showToast("视频已生成！");
      }
    } catch (err) {
      status.textContent = "失败";
      showToast(`生成失败：${err.message}`);
    } finally {
      setBusy(button, false, "生成视频");
    }
  }

  async function generateModel() {
    const button = document.getElementById("generateModel");
    const status = document.getElementById("modelStatus");
    setBusy(button, true, "处理中...");
    status.textContent = "处理中";
    renderPipeline("running-mv");

    try {
      const allIds = state.selectedAssets.model;
      if (!allIds.length) throw new Error("请先从资产库选择奶娃图片作为模型素材");

      const resp = await apiFetch("/api/generate/model", { method: "POST", body: JSON.stringify({ assetIds: allIds, provider: valueOf("modelProvider"), format: valueOf("modelFormat"), outputFormats: ["glb", "stl"], quality: valueOf("modelQuality"), texture: valueOf("modelTexture"), prompt: valueOf("modelPrompt") }) });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "生成失败");

      state.assets.unshift(data.asset);
      refreshBalance();
      renderPipeline("running-hunyuan");

      if (data.asset.jobId) {
        status.textContent = "生成中";
        startPolling(data.asset.jobId, data.asset.id, "model");
        showToast("3D 模型任务已提交，正在生成中...");
      } else {
        renderPipeline("done", data.asset);
        bindModelPipelineActions();
        status.textContent = "已完成";
        showToast("3D 模型已生成！");
      }
    } catch (err) {
      renderPipeline("idle");
      status.textContent = "失败";
      showToast(`生成失败：${err.message}`);
    } finally {
      setBusy(button, false, "生成 3D 模型");
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // FILE UPLOAD & POLLING
  // ═══════════════════════════════════════════════════════════════════

  async function uploadFiles(files, titlePrefix = "上传图片") {
    if (!files.length) return [];
    const ids = [];
    for (const file of files) {
      try {
        const base64 = await fileToBase64(file);
        const resp = await apiFetch("/api/upload/image", { method: "POST", body: JSON.stringify({ data: base64, name: file.name, mimeType: file.type, title: `${titlePrefix}：${file.name}` }) });
        if (resp.ok) { const d = await resp.json(); if (d.asset?.id) ids.push(d.asset.id); }
      } catch (err) { console.warn(`Upload failed: ${file.name}`, err); }
    }
    return ids;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error(`读取 ${file.name} 失败`));
      r.readAsDataURL(file);
    });
  }

  function startPolling(jobId, assetId, assetType) {
    let attempts = 0;
    const timer = setInterval(async () => {
      attempts++;
      if (attempts > 120) { stopPolling(jobId); showToast("任务超时，请稍后查看"); return; }
      try {
        const resp = await apiFetch(`/api/jobs/${jobId}/poll`, { method: "POST" });
        const data = await resp.json();
        if (data.completed) {
          stopPolling(jobId);
          const idx = state.assets.findIndex((a) => a.id === assetId);
          if (idx !== -1) state.assets[idx] = mergeAssetJobResult(state.assets[idx], data.job?.result || {});
          renderAssets();
          showToast(`${assetType === "video" ? "视频" : "3D 模型"}生成完成！`);
          if (assetType === "model") {
            renderPipeline("done", state.assets[idx]);
            bindModelPipelineActions();
          }
        }
      } catch { /* retry next interval */ }
    }, POLL_INTERVAL);
    state.pollingTimers[jobId] = timer;
  }

  function stopPolling(jobId) { if (state.pollingTimers[jobId]) { clearInterval(state.pollingTimers[jobId]); delete state.pollingTimers[jobId]; } }

  // ═══════════════════════════════════════════════════════════════════
  // ASSETS & CREDITS
  // ═══════════════════════════════════════════════════════════════════

  async function loadAssets() {
    try {
      const resp = await apiFetch("/api/assets");
      if (!resp.ok) return;
      const data = await resp.json();
      state.assets = data.assets || [];
    } catch { /* offline */ }
  }

  async function refreshBalance() {
    try {
      const resp = await apiFetch("/api/credits/balance");
      if (resp.ok) { const d = await resp.json(); if (state.user) { state.user.credits = d.balance; updateUserUI(); } }
    } catch { /* ignore */ }
  }

  async function loadCreditsPage() {
    try {
      // Load balance
      const balResp = await apiFetch("/api/credits/balance");
      if (balResp.ok) {
        const balData = await balResp.json();
        const balEl = document.getElementById("credits-balance-number");
        if (balEl) balEl.textContent = balData.balance;
      }

      // Load history
      const resp = await apiFetch("/api/credits/history?limit=20");
      if (!resp.ok) return;
      const data = await resp.json();
      const container = document.getElementById("credit-history");
      if (!container) return;

      const rows = data.transactions.map((t) => `<tr><td>${t.created_at?.slice(0, 19) || ""}</td><td>${{ charge: "充值", consume: "消费", refund: "退款", bonus: "赠送" }[t.type] || t.type}</td><td>${t.amount > 0 ? "+" : ""}${t.amount}</td><td>${t.balance_after}</td><td>${escapeHtml(t.description)}</td></tr>`).join("");
      container.innerHTML = `<table class="credit-table"><thead><tr><th>时间</th><th>类型</th><th>积分</th><th>余额</th><th>说明</th></tr></thead><tbody>${rows || '<tr><td colspan="5" style="text-align:center;color:#667085">暂无记录</td></tr>'}</tbody></table>`;
    } catch { /* ignore */ }
  }

  function renderAssets() {
    const filter = document.getElementById("assetFilter")?.value || "all";
    const filtered = filter === "all" ? state.assets : state.assets.filter((a) => a.type === filter);
    const grid = document.getElementById("assetGrid");
    const summary = document.getElementById("assetSummary");
    const sidebar = document.getElementById("sidebarAssetCount");

    if (summary) summary.textContent = `${filtered.length} 个`;
    if (sidebar) sidebar.textContent = `${state.assets.length} 个资产 · ${state.user?.credits ?? '--'} 积分`;

    if (!filtered.length) { grid.innerHTML = emptyState("暂无资产", "完成生成任务后，图片、视频和模型会出现在这里。"); return; }

    grid.innerHTML = filtered.map((asset) => `
      <article class="asset-card">
        <div class="asset-preview ${asset.type}">${renderAssetPreview(asset)}</div>
        <div class="asset-body">
          <strong>${escapeHtml(asset.title)}${asset.status === "processing" ? " (处理中)" : ""}</strong>
          <p>${escapeHtml(asset.description || "")}</p>
          <div class="tags">${(asset.tags || []).map((t) => `<span class="tag">${escapeHtml(typeof t === "string" ? t : "")}</span>`).join("")}</div>
          <div class="asset-actions">${renderAssetActions(asset)}</div>
        </div>
      </article>
    `).join("");

    bindAssetActions();
  }

  function renderAssetPreview(asset) {
    if (asset.url && asset.type === "image") return `<img src="${escapeHtml(asset.url)}" alt="${escapeHtml(asset.title)}" style="width:100%;height:100%;object-fit:cover;" />`;
    if (asset.type === "model") {
      const files = getModelFiles(asset);
      const previewImage = asset.previewImageUrl || files.find((file) => file.previewImageUrl)?.previewImageUrl;
      const glbUrl = getModelFileUrl(asset, "glb") || asset.url;
      if (previewImage) return `<img src="${escapeHtml(previewImage)}" alt="${escapeHtml(asset.title)}" style="width:100%;height:100%;object-fit:cover;" />`;
      if (glbUrl) return `<model-viewer src="${escapeHtml(glbUrl)}" camera-controls auto-rotate interaction-prompt="none" style="width:100%;height:100%;background:transparent;"></model-viewer>`;
    }
    return asset.type === "image" ? "IMG" : asset.type === "video" ? "MP4" : "3D";
  }

  function renderAssetActions(asset) {
    if (asset.status === "processing" && asset.jobId) return `<button type="button" data-poll="${asset.id}">检查进度</button>`;
    if (asset.type === "image") return `<button type="button" data-use-video="${asset.id}">用于视频</button><button type="button" data-use-model="${asset.id}">用于模型</button>`;
    if (asset.url && asset.type === "video") return `<button type="button" data-preview-video="${asset.id}">播放</button>`;
    if (asset.type === "model") {
      const glbUrl = getModelFileUrl(asset, "glb") || asset.url;
      const stlUrl = getModelFileUrl(asset, "stl");
      const actions = [];
      if (glbUrl) actions.push(`<button type="button" data-preview-model="${asset.id}">预览 GLB</button>`, `<a href="${escapeHtml(glbUrl)}" target="_blank" rel="noopener" download>下载 GLB</a>`);
      if (stlUrl) actions.push(`<a href="${escapeHtml(stlUrl)}" target="_blank" rel="noopener" download>下载 STL</a>`);
      if (actions.length) return actions.join("");
    }
    return `<button type="button" data-preview="${asset.id}">预览</button>`;
  }

  function getModelFiles(asset = {}) {
    const payloadFiles = Array.isArray(asset.payload?.modelFiles) ? asset.payload.modelFiles : [];
    const files = Array.isArray(asset.modelFiles) ? asset.modelFiles : payloadFiles;
    return files.filter((file) => file && file.url).map((file) => ({ ...file, type: String(file.type || inferFileType(file.url)).toLowerCase() }));
  }

  function getModelFileUrl(asset, type) {
    const wanted = String(type || "").toLowerCase();
    if (wanted === "glb" && asset.glbUrl) return asset.glbUrl;
    if (wanted === "stl" && asset.stlUrl) return asset.stlUrl;
    const file = getModelFiles(asset).find((item) => item.type === wanted);
    return file?.url || "";
  }

  function inferFileType(url = "") {
    const clean = String(url).split("?")[0].split("#")[0].toLowerCase();
    const match = clean.match(/\.([a-z0-9]+)$/);
    return match ? match[1] : "file";
  }

  function mergeAssetJobResult(asset, result = {}) {
    const nextPayload = { ...(asset.payload || {}) };
    if (Array.isArray(result.modelFiles)) nextPayload.modelFiles = result.modelFiles;
    return { ...asset, status: "completed", ...result, payload: nextPayload };
  }

  function selectAssetForWorkflow(workflow, assetId) {
    const asset = state.assets.find((a) => a.id === assetId && a.type === "image");
    if (!asset) return;
    state.selectedAssets[workflow] = [assetId];
    renderSelectedAssetThumbs(`${workflow}Thumbs`, state.selectedAssets[workflow]);
  }

  function renderSelectedAssetThumbs(targetId, assetIds) {
    const target = document.getElementById(targetId);
    if (!target) return;
    const selected = assetIds.map((id) => state.assets.find((a) => a.id === id)).filter(Boolean);
    target.innerHTML = selected.map((asset) => `
      <div class="thumb selected-asset">
        ${asset.url ? `<img src="${escapeHtml(asset.url)}" alt="${escapeHtml(asset.title)}" />` : ""}
        <span>${escapeHtml(asset.title)}</span>
      </div>
    `).join("");
  }

  function bindAssetActions() {
    const grid = document.getElementById("assetGrid");
    grid?.querySelectorAll("[data-use-video]").forEach((b) => b.addEventListener("click", () => {
      selectAssetForWorkflow("video", b.dataset.useVideo);
      setPage("video");
      showToast("已选择该奶娃图片作为视频生成素材。");
    }));
    grid?.querySelectorAll("[data-use-model]").forEach((b) => b.addEventListener("click", () => {
      selectAssetForWorkflow("model", b.dataset.useModel);
      setPage("model");
      showToast("已选择该奶娃图片作为模型生成素材。");
    }));
    grid?.querySelectorAll("[data-preview-video]").forEach((b) => b.addEventListener("click", () => {
      const asset = state.assets.find((a) => a.id === b.dataset.previewVideo);
      if (asset?.url) window.open(asset.url, "_blank", "noopener");
      else showToast("视频文件尚未生成");
    }));
    grid?.querySelectorAll("[data-preview-model]").forEach((b) => b.addEventListener("click", () => {
      const asset = state.assets.find((a) => a.id === b.dataset.previewModel);
      showModelPreview(asset);
    }));
    grid?.querySelectorAll("[data-preview]").forEach((b) => b.addEventListener("click", () => {
      const asset = state.assets.find((a) => a.id === b.dataset.preview);
      if (asset?.url) window.open(asset.url, "_blank", "noopener");
      else showToast("预览功能需真实文件支持");
    }));
    grid?.querySelectorAll("[data-poll]").forEach((b) => b.addEventListener("click", async () => {
      const asset = state.assets.find((a) => a.id === b.dataset.poll);
      if (!asset?.jobId) return;
      try {
        const resp = await apiFetch(`/api/jobs/${asset.jobId}/poll`, { method: "POST" });
        const data = await resp.json();
        if (data.completed) {
          const idx = state.assets.findIndex((a) => a.id === asset.id);
          if (idx !== -1) state.assets[idx] = mergeAssetJobResult(state.assets[idx], data.job?.result || {});
          renderAssets();
          if (asset.type === "model") {
            renderPipeline("done", state.assets[idx]);
            bindModelPipelineActions();
          }
          showToast("任务已完成！");
        }
        else showToast("仍在处理中...");
      } catch (err) { showToast(err.message); }
    }));
  }

  function showModelPreview(asset) {
    if (!asset) return showToast("模型资产不存在");
    const glbUrl = getModelFileUrl(asset, "glb") || asset.url;
    const stlUrl = getModelFileUrl(asset, "stl");
    const previewImage = asset.previewImageUrl || getModelFiles(asset).find((file) => file.previewImageUrl)?.previewImageUrl;
    if (!glbUrl && !previewImage) return showToast("GLB 预览文件尚未生成");

    const target = document.getElementById("modelPipeline");
    if (target) {
      const preview = glbUrl
        ? `<model-viewer src="${escapeHtml(glbUrl)}" camera-controls auto-rotate shadow-intensity="0.7" style="width:100%;height:260px;background:#f8fafc;border-radius:8px;"></model-viewer>`
        : `<img src="${escapeHtml(previewImage)}" alt="${escapeHtml(asset.title)}" style="width:100%;max-height:260px;object-fit:cover;border-radius:8px;" />`;
      target.innerHTML = `<div class="model-preview-panel"><strong>${escapeHtml(asset.title)}</strong>${preview}<div class="model-file-actions">${glbUrl ? `<a href="${escapeHtml(glbUrl)}" target="_blank" rel="noopener" download>下载 GLB 预览文件</a>` : ""}${stlUrl ? `<a href="${escapeHtml(stlUrl)}" target="_blank" rel="noopener" download>下载 STL 打印文件</a>` : ""}</div></div>`;
      setPage("model");
      showToast("已打开 GLB 模型预览");
      return;
    }
    if (glbUrl) window.open(glbUrl, "_blank", "noopener");
  }

  // ═══════════════════════════════════════════════════════════════════
  // UI HELPERS
  // ═══════════════════════════════════════════════════════════════════

  function setUploads(bucket, files, targetId) { state.uploads[bucket] = files; renderThumbs(targetId, files); }

  function renderThumbs(targetId, files) {
    const target = document.getElementById(targetId);
    if (!target) return;
    target.innerHTML = "";
    files.forEach((file) => {
      const card = document.createElement("div"); card.className = "thumb";
      const img = document.createElement("img"); img.src = URL.createObjectURL(file); img.alt = file.name;
      const name = document.createElement("span"); name.textContent = file.name;
      card.append(img, name); target.appendChild(card);
    });
  }

  function renderGenerated(targetId, asset) {
    const target = document.getElementById(targetId);
    if (!target) return;
    const mark = asset.type === "image" ? "IMG" : asset.type === "video" ? "MP4" : "3D";
    const artClass = asset.type === "video" ? "video" : asset.type === "model" ? "model" : "";
    let preview = asset.url && asset.type === "image" ? `<img src="${escapeHtml(asset.url)}" alt="${escapeHtml(asset.title)}" style="width:100%;height:100%;object-fit:cover;" />` : mark;
    if (asset.type === "model") {
      const glbUrl = getModelFileUrl(asset, "glb") || asset.url;
      const previewImage = asset.previewImageUrl || getModelFiles(asset).find((file) => file.previewImageUrl)?.previewImageUrl;
      if (glbUrl) preview = `<model-viewer src="${escapeHtml(glbUrl)}" camera-controls auto-rotate interaction-prompt="none" style="width:100%;height:100%;background:transparent;"></model-viewer>`;
      else if (previewImage) preview = `<img src="${escapeHtml(previewImage)}" alt="${escapeHtml(asset.title)}" style="width:100%;height:100%;object-fit:cover;" />`;
    }
    target.innerHTML = `<article class="generated-card"><div class="generated-art ${artClass}">${preview}</div><div class="generated-meta"><strong>${escapeHtml(asset.title)}</strong><span>${escapeHtml(asset.description || "")}</span></div></article>`;
  }

  function renderPipeline(mode, asset) {
    const modelLinks = asset && asset.type === "model" ? renderModelResultLinks(asset) : "";
    const steps = [
      { title: "生成正面、侧面、背面多视角", state: mode === "idle" ? "pending" : mode === "running-mv" ? "running" : "done" },
      { title: "调用腾讯混元生成 GLB 预览和 STL 打印文件", state: mode === "done" ? "done" : mode === "running-hunyuan" ? "running" : "pending" },
      { title: asset ? `保存到资产库：${asset.title}` : "保存模型资产", state: mode === "done" ? "done" : "pending" }
    ];
    const el = document.getElementById("modelPipeline");
    if (!el) return;
    el.innerHTML = steps.map((s) => {
      const p = s.state === "done" ? 100 : s.state === "running" ? 58 : 0;
      const l = s.state === "done" ? "完成" : s.state === "running" ? "处理中" : "等待";
      return `<div class="pipeline-step ${s.state}"><div class="pipeline-row"><strong>${escapeHtml(s.title)}</strong><span>${l}</span></div><div class="progress" style="--value: ${p}%"><b></b></div></div>`;
    }).join("") + modelLinks;
  }

  function renderModelResultLinks(asset) {
    const glbUrl = getModelFileUrl(asset, "glb") || asset.url;
    const stlUrl = getModelFileUrl(asset, "stl");
    if (!glbUrl && !stlUrl) return "";
    return `<div class="model-file-actions">${glbUrl ? `<button type="button" data-inline-preview-model="${asset.id}">预览 GLB</button><a href="${escapeHtml(glbUrl)}" target="_blank" rel="noopener" download>下载 GLB</a>` : ""}${stlUrl ? `<a href="${escapeHtml(stlUrl)}" target="_blank" rel="noopener" download>下载 STL</a>` : ""}</div>`;
  }

  function bindModelPipelineActions() {
    document.querySelectorAll("[data-inline-preview-model]").forEach((button) => {
      button.addEventListener("click", () => {
        const asset = state.assets.find((item) => item.id === button.dataset.inlinePreviewModel);
        showModelPreview(asset);
      });
    });
  }

  function clearPose() {
    state.uploads.pose = [];
    state.uploads.naiwa = [];
    const poseFiles = document.getElementById("poseFiles");
    const naiwaFiles = document.getElementById("naiwaFiles");
    if (poseFiles) poseFiles.value = "";
    if (naiwaFiles) naiwaFiles.value = "";
    document.getElementById("poseThumbs").innerHTML = "";
    document.getElementById("naiwaThumbs").innerHTML = "";
    document.getElementById("posePrompt").value = "";
    document.getElementById("posePreview").innerHTML = emptyState("暂无结果", "生成后会得到奶娃图片资产，视频和 3D 模型必须从资产库选择该资产继续制作。");
    document.getElementById("poseStatus").textContent = "等待输入";
  }

  function loadDemoPose() { showToast("请上传两类图片：角色原图 + 对应奶娃参考图。系统会把角色特征融合到奶娃风格中。"); }
  function seedAssets() { showToast("示例资产功能暂不可用，请使用真实生成"); }

  function setBusy(button, busy, label) { if (!button) return; button.disabled = busy; button.textContent = label; }
  function valueOf(id) { return document.getElementById(id)?.value?.trim() || ""; }
  function emptyState(title, text) { return `<div class="empty-state"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(text)}</span></div>`; }

  function showToast(message) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("show"), 3200);
  }

  function createFileList(files) { const t = new DataTransfer(); files.forEach((f) => t.items.add(f)); return t.files; }
  function escapeHtml(v) { return String(v || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;"); }
})();
