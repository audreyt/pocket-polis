import { api, copyText, show } from "./common.js";
import { shareUrls, startHome } from "./home.js";
import { lang, t } from "./i18n.js";

const form = document.getElementById("create-form");
const errorNode = document.getElementById("create-error");
const createdPanel = document.getElementById("created");
const button = document.getElementById("create-button");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  show(errorNode, false);
  button.disabled = true;
  try {
    const seeds = document
      .getElementById("seeds")
      .value.split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const data = await api("/api/conversations", {
      method: "POST",
      body: {
        title: document.getElementById("title").value,
        description: document.getElementById("description").value,
        seedStatements: seeds,
        autoApprove: document.getElementById("auto-approve").checked,
        allowSubmissions: document.getElementById("allow-submissions").checked,
        openData: document.getElementById("open-data").checked,
      },
    });
    const { participate, report, admin } = shareUrls(data.urls, location.origin, lang);
    document.getElementById("participate-url").textContent = participate;
    document.getElementById("report-url").textContent = report;
    document.getElementById("admin-url").textContent = admin;
    document.getElementById("admin-link").href = admin;
    document.getElementById("participate-link").href = participate;
    show(createdPanel, true);
    form.classList.add("hidden");
    createdPanel.scrollIntoView({ behavior: "smooth" });
  } catch (error) {
    errorNode.textContent = t("h.createFail", { msg: error.message });
    show(errorNode, true);
    button.disabled = false;
  }
});

document.addEventListener("click", (event) => {
  const target = event.target.closest("button[data-copy]");
  if (!target) return;
  copyText(document.getElementById(target.dataset.copy).textContent.trim(), target);
});

// 監聽器先掛好才載入語言，語言檔還在下載時送出表單也不會變成整頁跳轉
startHome();
