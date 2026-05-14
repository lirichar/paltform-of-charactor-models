(function () {
  const STORAGE_KEY = "ai-character-platform-assets";
  const API_BASE = window.location.protocol === "file:" ? "http://localhost:5178" : "";

  const providerNames = {
    doubao: "豆包图像生成",
    gpt: "GPT Image",
    nanobanana: "Nano Banana"
  };

  const poseNames = {
    stand: "站立展示",
    walk: "行走动态",
    action: "战斗姿态",
    sit: "坐姿",
    custom: "自定义姿势"
  };

  const viewModeNames = {
    multi: "多视角",
    single: "单视角",
    auto: "自动识别"
  };

  const state = {
    page: "pose",
    pose: "stand",
    providerConfigs: [],
    uploads: {
      pose: [],
      video: [],
      model: []
    },
    assets: loadAssets()
  };

  const api = {
    generatePoseImage(payload) {
      return postOrMock("/api/generate/pose-image", payload, () => mockRequest({
        type: "image",
        title: `${poseNames[payload.pose]}角色图`,
        description: `${providerNames[payload.provider]} 生成，输入模式：${viewModeNames[payload.viewMode]}。`,
        tags: [providerNames[payload.provider], viewModeNames[payload.viewMode], poseNames[payload.pose]],
        payload
      }));
    },

    generateSeedanceVideo(payload) {
      return postOrMock("/api/generate/video", payload, () => mockRequest({
        type: "video",
        title: "Seedance 角色视频",
        description: `${payload.ratio}，${payload.duration} 秒，镜头：${payload.camera}，运动：${payload.motion}。`,
        tags: ["Seedance", payload.ratio, `${payload.duration}秒`],
        payload
      }));
    },

    generateHunyuanModel(payload) {
      return postOrMock("/api/generate/model", payload, async () => {
        await mockDelay(380);
        return {
          id: createId(),
          type: "model",
          title: `角色模型.${payload.format}`,
          description: `先由 ${providerNames[payload.provider]} 补齐多视角，再调用腾讯混元生成 ${payload.format.toUpperCase()}。`,
          tags: [providerNames[payload.provider], "腾讯混元", payload.format.toUpperCase(), payload.quality],
          createdAt: new Date().toISOString(),
          payload
        };
      });
    }
  };

  boot();

  function boot() {
    bindNavigation();
    bindOptionGroup("poseOptions", (value) => {
      state.pose = value;
    });
    bindUpload("poseFiles", "poseThumbs", "pose");
    bindUpload("videoFiles", "videoThumbs", "video");
    bindUpload("modelFiles", "modelThumbs", "model");
    bindDropzones();
    bindActions();
    syncAssetsFromServer();
    loadProviderConfigs();
    renderAssets();
    renderPipeline("idle");
  }

  function bindNavigation() {
    document.querySelectorAll(".nav-item").forEach((button) => {
      button.addEventListener("click", () => setPage(button.dataset.page));
    });
  }

  function setPage(page) {
    state.page = page;
    document.querySelectorAll(".nav-item").forEach((button) => {
      button.classList.toggle("active", button.dataset.page === page);
    });
    document.querySelectorAll(".page").forEach((section) => {
      section.classList.toggle("active", section.id === `page-${page}`);
    });
  }

  function bindOptionGroup(id, onChange) {
    const group = document.getElementById(id);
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
    input.addEventListener("change", () => {
      setUploads(bucket, Array.from(input.files || []), targetId);
    });
  }

  function bindDropzones() {
    document.querySelectorAll(".dropzone").forEach((zone) => {
      const bucket = zone.dataset.dropzone;
      const input = zone.querySelector("input");
      const targetId = `${bucket}Thumbs`;

      zone.addEventListener("dragover", (event) => {
        event.preventDefault();
        zone.classList.add("is-dragging");
      });
      zone.addEventListener("dragleave", () => zone.classList.remove("is-dragging"));
      zone.addEventListener("drop", (event) => {
        event.preventDefault();
        zone.classList.remove("is-dragging");
        const files = Array.from(event.dataTransfer.files || []).filter((file) => file.type.startsWith("image/"));
        input.files = createFileList(files);
        setUploads(bucket, files, targetId);
      });
    });
  }

  function bindActions() {
    document.getElementById("generatePose").addEventListener("click", generatePose);
    document.getElementById("generateVideo").addEventListener("click", generateVideo);
    document.getElementById("generateModel").addEventListener("click", generateModel);
    document.getElementById("clearPose").addEventListener("click", clearPose);
    document.getElementById("loadDemoPose").addEventListener("click", loadDemoPose);
    document.getElementById("createDemoAssets").addEventListener("click", seedAssets);
    document.getElementById("assetFilter").addEventListener("change", renderAssets);
    document.getElementById("refreshProviderConfigs").addEventListener("click", loadProviderConfigs);

    document.querySelectorAll("[data-open-assets]").forEach((button) => {
      button.addEventListener("click", () => {
        document.getElementById("assetFilter").value = button.dataset.openAssets;
        setPage("assets");
        renderAssets();
      });
    });
  }

  async function generatePose() {
    if (!state.uploads.pose.length) {
      showToast("请先上传角色图片。");
      return;
    }

    const button = document.getElementById("generatePose");
    const status = document.getElementById("poseStatus");
    setBusy(button, true, "生成中...");
    status.textContent = "生成中";

    try {
      const asset = await api.generatePoseImage({
        files: state.uploads.pose.map(fileMeta),
        viewMode: valueOf("poseViewMode"),
        provider: valueOf("poseProvider"),
        pose: state.pose,
        prompt: valueOf("posePrompt")
      });
      addAsset(asset);
      renderGenerated("posePreview", asset);
      status.textContent = "已完成";
      showToast("姿势图片已生成，并保存到资产库。");
    } finally {
      setBusy(button, false, "生成姿势图片");
    }
  }

  async function generateVideo() {
    const selectedImages = getAssetsByType("image");
    if (!state.uploads.video.length && !selectedImages.length) {
      showToast("请上传图片，或先在第一步生成图片资产。");
      return;
    }

    const button = document.getElementById("generateVideo");
    const status = document.getElementById("videoStatus");
    setBusy(button, true, "提交中...");
    status.textContent = "生成中";

    try {
      const asset = await api.generateSeedanceVideo({
        files: state.uploads.video.map(fileMeta),
        assetIds: selectedImages.map((item) => item.id),
        ratio: valueOf("videoRatio"),
        duration: valueOf("videoDuration"),
        motion: valueOf("videoMotion"),
        camera: valueOf("videoCamera"),
        prompt: valueOf("videoPrompt")
      });
      addAsset(asset);
      renderGenerated("videoPreview", asset);
      status.textContent = "已完成";
      showToast("Seedance 视频已生成，并保存到资产库。");
    } finally {
      setBusy(button, false, "生成视频");
    }
  }

  async function generateModel() {
    const selectedImages = getAssetsByType("image");
    if (!state.uploads.model.length && !selectedImages.length) {
      showToast("请上传图片，或先生成图片资产。");
      return;
    }

    const button = document.getElementById("generateModel");
    const status = document.getElementById("modelStatus");
    setBusy(button, true, "处理链路中...");
    status.textContent = "处理中";

    renderPipeline("running-mv");
    await mockDelay(520);
    renderPipeline("running-hunyuan");

    try {
      const asset = await api.generateHunyuanModel({
        files: state.uploads.model.map(fileMeta),
        assetIds: selectedImages.map((item) => item.id),
        provider: valueOf("modelProvider"),
        format: valueOf("modelFormat"),
        quality: valueOf("modelQuality"),
        texture: valueOf("modelTexture"),
        prompt: valueOf("modelPrompt")
      });
      addAsset(asset);
      renderPipeline("done", asset);
      status.textContent = "已完成";
      showToast("3D 模型文件已生成，并保存到资产库。");
    } finally {
      setBusy(button, false, "生成 3D 模型");
    }
  }

  async function loadProviderConfigs() {
    const summary = document.getElementById("providerConfigSummary");
    summary.textContent = "加载中";

    try {
      const response = await fetch(`${API_BASE}/api/provider-configs`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      state.providerConfigs = data.providers || [];
      renderProviderConfigs();
    } catch (error) {
      summary.textContent = "后端未启动";
      document.getElementById("providerConfigGrid").innerHTML = emptyState(
        "无法加载配置",
        "请先通过 npm start 启动本地后端，再配置模型 API。"
      );
    }
  }

  function renderProviderConfigs() {
    const grid = document.getElementById("providerConfigGrid");
    const enabledCount = state.providerConfigs.filter((item) => item.enabled).length;
    document.getElementById("providerConfigSummary").textContent = `${enabledCount}/${state.providerConfigs.length} 已启用`;

    grid.innerHTML = state.providerConfigs.map((provider) => `
      <article class="provider-card" data-provider-id="${provider.id}">
        <div class="provider-card-head">
          <div class="provider-title">
            <strong>${escapeHtml(provider.name)}</strong>
            <span>${escapeHtml(provider.category)} · ${provider.hasApiKey ? `已保存密钥 ${provider.apiKeyMasked}` : "未保存密钥"}</span>
          </div>
          <label class="switch-row">
            <input type="checkbox" data-field="enabled" ${provider.enabled ? "checked" : ""} />
            启用
          </label>
        </div>
        <div class="provider-form">
          <div class="field full">
            <label>Endpoint</label>
            <input data-field="endpoint" value="${escapeHtml(provider.endpoint || "")}" placeholder="https://api.example.com/v1/..." />
          </div>
          <div class="field">
            <label>API Key</label>
            <input data-field="apiKey" type="password" placeholder="${provider.hasApiKey ? "留空保持已有密钥" : "输入 API Key"}" />
          </div>
          <div class="field">
            <label>认证方式</label>
            <select data-field="authType">
              <option value="bearer" ${provider.authType === "bearer" ? "selected" : ""}>Authorization: Bearer</option>
              <option value="x-api-key" ${provider.authType === "x-api-key" ? "selected" : ""}>x-api-key</option>
              <option value="x-goog-api-key" ${provider.authType === "x-goog-api-key" ? "selected" : ""}>x-goog-api-key</option>
              <option value="none" ${provider.authType === "none" ? "selected" : ""}>无认证</option>
            </select>
          </div>
          <div class="field">
            <label>请求方式</label>
            <select data-field="method">
              <option value="POST" ${provider.method === "POST" ? "selected" : ""}>POST</option>
              <option value="GET" ${provider.method === "GET" ? "selected" : ""}>GET</option>
            </select>
          </div>
          <div class="field">
            <label>请求模式</label>
            <select data-field="requestMode">
              <option value="generic-json" ${provider.requestMode === "generic-json" ? "selected" : ""}>通用 JSON</option>
              <option value="openai-image" ${provider.requestMode === "openai-image" ? "selected" : ""}>OpenAI 图片</option>
              <option value="gemini-image" ${provider.requestMode === "gemini-image" ? "selected" : ""}>Gemini/Nano Banana 图片</option>
              <option value="volcengine-seedream-image" ${provider.requestMode === "volcengine-seedream-image" ? "selected" : ""}>火山方舟 Seedream 图片</option>
              <option value="volcengine-seedance-task" ${provider.requestMode === "volcengine-seedance-task" ? "selected" : ""}>火山方舟 Seedance 任务</option>
              <option value="tencent-hunyuan3d" ${provider.requestMode === "tencent-hunyuan3d" ? "selected" : ""}>腾讯混元 3D</option>
            </select>
          </div>
          <div class="field">
            <label>模型名</label>
            <input data-field="model" value="${escapeHtml(provider.model || "")}" placeholder="例如 gpt-image-1 / seedance-..." />
          </div>
          <div class="field">
            <label>结果 URL 路径</label>
            <input data-field="responseAssetUrlPath" value="${escapeHtml(provider.responseAssetUrlPath || "")}" placeholder="例如 data.0.url" />
          </div>
          <div class="field full">
            <label>额外 Headers(JSON)</label>
            <textarea data-field="extraHeaders" placeholder='{"X-Custom-Header":"value"}'>${escapeHtml(JSON.stringify(provider.extraHeaders || {}, null, 2))}</textarea>
          </div>
          <div class="provider-actions">
            <button class="secondary-button" data-action="test-provider" type="button">测试</button>
            <button class="primary-button" data-action="save-provider" type="button">保存配置</button>
          </div>
        </div>
      </article>
    `).join("");

    grid.querySelectorAll("[data-action='save-provider']").forEach((button) => {
      button.addEventListener("click", () => saveProviderConfig(button.closest(".provider-card")));
    });
    grid.querySelectorAll("[data-action='test-provider']").forEach((button) => {
      button.addEventListener("click", () => showToast("测试会在下一步接入专用探测接口；当前请保存后用生成任务验证。"));
    });
  }

  async function saveProviderConfig(card) {
    const button = card.querySelector("[data-action='save-provider']");
    const payload = collectProviderCard(card);
    setBusy(button, true, "保存中...");

    try {
      const response = await fetch(`${API_BASE}/api/provider-configs`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      state.providerConfigs = state.providerConfigs.map((item) => item.id === data.provider.id ? data.provider : item);
      renderProviderConfigs();
      showToast(`${data.provider.name} 配置已保存。`);
    } catch (error) {
      showToast("保存失败，请确认后端已启动。");
    } finally {
      setBusy(button, false, "保存配置");
    }
  }

  function collectProviderCard(card) {
    const payload = { id: card.dataset.providerId };
    card.querySelectorAll("[data-field]").forEach((input) => {
      const field = input.dataset.field;
      payload[field] = input.type === "checkbox" ? input.checked : input.value;
    });
    return payload;
  }

  function clearPose() {
    state.uploads.pose = [];
    document.getElementById("poseFiles").value = "";
    document.getElementById("poseThumbs").innerHTML = "";
    document.getElementById("posePrompt").value = "";
    document.getElementById("posePreview").innerHTML = emptyState("暂无结果", "生成后会得到可继续用于视频和 3D 的图片资产。");
    document.getElementById("poseStatus").textContent = "等待输入";
  }

  function loadDemoPose() {
    const asset = {
      id: createId(),
      type: "image",
      title: "示例角色参考图",
      description: "用于演示流程的本地示例输入。",
      tags: ["示例", "参考图"],
      createdAt: new Date().toISOString(),
      payload: { demo: true }
    };
    addAsset(asset);
    renderGenerated("posePreview", asset);
    document.getElementById("poseStatus").textContent = "示例已载入";
    showToast("已添加示例图片资产，可继续生成视频或模型。");
  }

  function seedAssets() {
    addAsset({
      id: createId(),
      type: "image",
      title: "站立姿势角色图",
      description: "图片生成接口输出的角色姿势图。",
      tags: ["豆包图像生成", "站立展示"],
      createdAt: new Date().toISOString()
    });
    addAsset({
      id: createId(),
      type: "video",
      title: "角色展示短片",
      description: "Seedance 输出的视频结果。",
      tags: ["Seedance", "16:9", "5秒"],
      createdAt: new Date().toISOString()
    });
    addAsset({
      id: createId(),
      type: "model",
      title: "角色模型.glb",
      description: "腾讯混元输出的 3D 模型文件。",
      tags: ["腾讯混元", "GLB"],
      createdAt: new Date().toISOString()
    });
    showToast("示例资产已添加。");
  }

  function setUploads(bucket, files, targetId) {
    state.uploads[bucket] = files;
    renderThumbs(targetId, files);
  }

  function renderThumbs(targetId, files) {
    const target = document.getElementById(targetId);
    target.innerHTML = "";
    files.forEach((file) => {
      const card = document.createElement("div");
      card.className = "thumb";

      const image = document.createElement("img");
      image.src = URL.createObjectURL(file);
      image.alt = file.name;

      const name = document.createElement("span");
      name.textContent = file.name;

      card.append(image, name);
      target.appendChild(card);
    });
  }

  function renderGenerated(targetId, asset) {
    const target = document.getElementById(targetId);
    const mark = asset.type === "image" ? "IMG" : asset.type === "video" ? "MP4" : "3D";
    const artClass = asset.type === "video" ? "video" : asset.type === "model" ? "model" : "";
    target.innerHTML = `
      <article class="generated-card">
        <div class="generated-art ${artClass}">${mark}</div>
        <div class="generated-meta">
          <strong>${escapeHtml(asset.title)}</strong>
          <span>${escapeHtml(asset.description)}</span>
        </div>
      </article>
    `;
  }

  function renderPipeline(mode, asset) {
    const steps = [
      {
        title: "生成正面、侧面、背面多视角",
        state: mode === "idle" ? "pending" : mode === "running-mv" ? "running" : "done"
      },
      {
        title: "调用腾讯混元生成模型文件",
        state: mode === "done" ? "done" : mode === "running-hunyuan" ? "running" : "pending"
      },
      {
        title: asset ? `保存到资产库：${asset.title}` : "保存模型资产",
        state: mode === "done" ? "done" : "pending"
      }
    ];

    document.getElementById("modelPipeline").innerHTML = steps.map((step) => {
      const percent = step.state === "done" ? 100 : step.state === "running" ? 58 : 0;
      const label = step.state === "done" ? "完成" : step.state === "running" ? "处理中" : "等待";
      return `
        <div class="pipeline-step ${step.state}">
          <div class="pipeline-row">
            <strong>${escapeHtml(step.title)}</strong>
            <span>${label}</span>
          </div>
          <div class="progress" style="--value: ${percent}%"><b></b></div>
        </div>
      `;
    }).join("");
  }

  function renderAssets() {
    const filterEl = document.getElementById("assetFilter");
    const filter = filterEl ? filterEl.value : "all";
    const assets = filter === "all" ? state.assets : state.assets.filter((asset) => asset.type === filter);
    const grid = document.getElementById("assetGrid");
    const summary = document.getElementById("assetSummary");
    const sidebarCount = document.getElementById("sidebarAssetCount");

    if (summary) summary.textContent = `${assets.length} 个`;
    sidebarCount.textContent = `${state.assets.length} 个资产`;

    if (!assets.length) {
      grid.innerHTML = emptyState("暂无资产", "完成生成任务后，图片、视频和模型会出现在这里。");
      return;
    }

    grid.innerHTML = assets.map((asset) => `
      <article class="asset-card">
        <div class="asset-preview ${asset.type}">${assetLabel(asset.type)}</div>
        <div class="asset-body">
          <strong>${escapeHtml(asset.title)}</strong>
          <p>${escapeHtml(asset.description)}</p>
          <div class="tags">${(asset.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div>
          <div class="asset-actions">
            ${asset.type === "image" ? `<button type="button" data-use-video="${asset.id}">用于视频</button><button type="button" data-use-model="${asset.id}">用于模型</button>` : `<button type="button" data-preview="${asset.id}">预览</button>`}
          </div>
        </div>
      </article>
    `).join("");

    grid.querySelectorAll("[data-use-video]").forEach((button) => {
      button.addEventListener("click", () => {
        setPage("video");
        showToast("已将该图片作为视频生成参考。");
      });
    });
    grid.querySelectorAll("[data-use-model]").forEach((button) => {
      button.addEventListener("click", () => {
        setPage("model");
        showToast("已将该图片作为模型生成参考。");
      });
    });
    grid.querySelectorAll("[data-preview]").forEach((button) => {
      button.addEventListener("click", () => showToast("当前是前端预览，真实文件预览将在接入后端后启用。"));
    });
  }

  function addAsset(asset) {
    if (!state.assets.some((item) => item.id === asset.id)) {
      state.assets.unshift(asset);
    }
    saveAssets();
    renderAssets();
  }

  function getAssetsByType(type) {
    return state.assets.filter((asset) => asset.type === type);
  }

  async function syncAssetsFromServer() {
    if (!window.fetch) return;

    try {
      const response = await fetch(`${API_BASE}/api/assets`);
      if (!response.ok) return;
      const data = await response.json();
      if (!Array.isArray(data.assets)) return;

      const knownIds = new Set(state.assets.map((asset) => asset.id));
      data.assets.slice().reverse().forEach((asset) => {
        if (!knownIds.has(asset.id)) state.assets.unshift(asset);
      });
      saveAssets();
      renderAssets();
    } catch (error) {
      // The frontend can still run as a local static file when the backend is not started.
    }
  }

  function loadAssets() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    } catch (error) {
      return [];
    }
  }

  function saveAssets() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.assets));
  }

  async function postOrMock(path, payload, fallback) {
    if (!window.fetch) return fallback();

    try {
      const response = await fetch(`${API_BASE}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data.asset) throw new Error("Missing asset in response");
      return data.asset;
    } catch (error) {
      return fallback();
    }
  }

  function mockRequest(asset) {
    return mockDelay(680).then(() => ({
      id: createId(),
      createdAt: new Date().toISOString(),
      ...asset
    }));
  }

  function mockDelay(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function setBusy(button, busy, label) {
    button.disabled = busy;
    button.textContent = label;
  }

  function valueOf(id) {
    return document.getElementById(id).value.trim();
  }

  function fileMeta(file) {
    return {
      name: file.name,
      type: file.type,
      size: file.size
    };
  }

  function assetLabel(type) {
    return type === "image" ? "IMG" : type === "video" ? "MP4" : "3D";
  }

  function emptyState(title, text) {
    return `
      <div class="empty-state">
        <strong>${escapeHtml(title)}</strong>
        <span>${escapeHtml(text)}</span>
      </div>
    `;
  }

  function showToast(message) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.classList.add("show");
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 2200);
  }

  function createFileList(files) {
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    return transfer.files;
  }

  function createId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return `asset_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }
})();
