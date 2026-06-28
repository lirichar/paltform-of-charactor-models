(function () {
  const API = location.protocol === "file:" ? "http://localhost:5178" : "";
  const TOKEN = "ai-platform-token";

  document.addEventListener("DOMContentLoaded", () => {
    const refresh = by("refresh-assets");
    const type = by("admin-asset-type");
    const nav = document.querySelector('[data-page="assets"]');
    refresh?.addEventListener("click", loadAdminAssets);
    type?.addEventListener("change", loadAdminAssets);
    nav?.addEventListener("click", () => setTimeout(loadAdminAssets, 0));
  });

  async function loadAdminAssets() {
    const body = by("assets-body");
    if (!body) return;
    body.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#667085">加载中...</td></tr>`;
    try {
      const type = by("admin-asset-type")?.value || "";
      const resp = await api(`/api/admin/assets?limit=200${type ? `&type=${encodeURIComponent(type)}` : ""}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "加载失败");
      body.innerHTML = (data.assets || []).map(assetRow).join("") || `<tr><td colspan="7" style="text-align:center;color:#667085">暂无资产</td></tr>`;
      body.querySelectorAll("[data-save-asset]").forEach((button) => {
        button.addEventListener("click", () => saveAsset(button.dataset.saveAsset));
      });
    } catch (error) {
      body.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#c83227">${esc(error.message)}</td></tr>`;
    }
  }

  function assetRow(asset) {
    const payload = asset.payload || {};
    const cardType = payload.cardType || inferCardType(asset);
    const published = Boolean(payload.published);
    return `<tr data-asset-row="${esc(asset.id)}">
      <td><b>${esc(asset.title)}</b><br><small>${esc(asset.description || "")}</small></td>
      <td>${esc(asset.user?.email || asset.user_id || "")}</td>
      <td><span class="pill">${typeLabel(asset.type)}</span></td>
      <td><select data-card-type style="height:32px;border:1px solid #cbd5df;border-radius:7px;padding:0 8px">
        <option value="character" ${cardType === "character" ? "selected" : ""}>人物卡</option>
        <option value="scene" ${cardType === "scene" ? "selected" : ""}>场景卡</option>
        <option value="model" ${cardType === "model" ? "selected" : ""}>模型卡</option>
      </select></td>
      <td><label class="row"><input type="checkbox" data-published ${published ? "checked" : ""}> 已发布</label></td>
      <td>${time(asset.created_at)}</td>
      <td><button class="btn primary" data-save-asset="${esc(asset.id)}">保存</button></td>
    </tr>`;
  }

  async function saveAsset(id) {
    const row = document.querySelector(`[data-asset-row="${cssEscape(id)}"]`);
    if (!row) return;
    const payload = {
      cardType: row.querySelector("[data-card-type]")?.value || "character",
      published: Boolean(row.querySelector("[data-published]")?.checked)
    };
    const resp = await api(`/api/admin/assets/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(payload) });
    const data = await resp.json();
    toast(resp.ok ? "资产卡已保存" : (data.error || "保存失败"));
    if (resp.ok) loadAdminAssets();
  }

  function inferCardType(asset) {
    const text = [asset.title, asset.description, ...(asset.tags || []), asset.payload?.styleName, asset.payload?.prompt].filter(Boolean).join(" ").toLowerCase();
    if (/scene|背景|场景|空间|商品|产品|product/.test(text)) return "scene";
    if (asset.type === "model") return "model";
    return "character";
  }

  async function api(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    const token = localStorage.getItem(TOKEN);
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(`${API}${path}`, { ...options, headers });
  }

  function by(id) { return document.getElementById(id); }
  function typeLabel(type) { return ({ image: "图片", video: "视频", model: "模型" })[type] || type; }
  function time(value) { return value ? String(value).replace("T", " ").replace(/\.\d+Z?$/, "") : "-"; }
  function esc(value) { return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function cssEscape(value) { return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"'); }
  function toast(message) {
    const el = by("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("show"), 2800);
  }
})();
