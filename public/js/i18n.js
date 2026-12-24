// 多語系系統：zh-TW 與 en 內嵌於 STRINGS 以便零閃爍啟動，其餘 29 語依需要非同步載入 /locales/<lang>.json。
// 語言優先序：?lang= → localStorage → 瀏覽器語言（BCP-47 智慧比對，zh → zh-TW）。
const STORAGE_KEY = "polis-serverless:lang";

export const LOCALES = [
  { code: "en", name: "English", nativeName: "English", dir: "ltr" },
  { code: "zh-TW", name: "Traditional Mandarin", nativeName: "臺灣華文", dir: "ltr" },
  { code: "zh-CN", name: "Simplified Chinese", nativeName: "简体中文", dir: "ltr" },
  { "code": "ja", name: "Japanese", nativeName: "日本語", dir: "ltr" },
  { code: "ko", name: "Korean", nativeName: "한국어", dir: "ltr" },
  { code: "vi", name: "Vietnamese", nativeName: "Tiếng Việt", dir: "ltr" },
  { code: "th", name: "Thai", nativeName: "ไทย", dir: "ltr" },
  { code: "id", name: "Indonesian", nativeName: "Bahasa Indonesia", dir: "ltr" },
  { code: "ms", name: "Malay", nativeName: "Bahasa Melayu", dir: "ltr" },
  { code: "tl", name: "Tagalog", nativeName: "Tagalog", dir: "ltr" },
  { code: "hi", name: "Hindi", nativeName: "हिन्दी", dir: "ltr" },
  { code: "bn", name: "Bengali", nativeName: "বাংলা", dir: "ltr" },
  { code: "ta", name: "Tamil", nativeName: "தமிழ்", dir: "ltr" },
  { code: "ur", name: "Urdu", nativeName: "اردو", dir: "rtl" },
  { code: "ar", name: "Arabic", nativeName: "العربية", dir: "rtl" },
  { code: "fa", name: "Persian", nativeName: "فارسی", dir: "rtl" },
  { code: "he", name: "Hebrew", nativeName: "עברית", dir: "rtl" },
  { code: "es", name: "Spanish", nativeName: "Español", dir: "ltr" },
  { code: "pt-BR", name: "Portuguese (Brazil)", nativeName: "Português (Brasil)", dir: "ltr" },
  { code: "fr", name: "French", nativeName: "Français", dir: "ltr" },
  { code: "de", name: "German", nativeName: "Deutsch", dir: "ltr" },
  { code: "it", name: "Italian", nativeName: "Italiano", dir: "ltr" },
  { code: "nl", name: "Dutch", nativeName: "Nederlands", dir: "ltr" },
  { code: "pl", name: "Polish", nativeName: "Polski", dir: "ltr" },
  { code: "uk", name: "Ukrainian", nativeName: "Українська", dir: "ltr" },
  { code: "ru", name: "Russian", nativeName: "Русский", dir: "ltr" },
  { code: "sr", name: "Serbian", nativeName: "Српски", dir: "ltr" },
  { code: "tr", name: "Turkish", nativeName: "Türkçe", dir: "ltr" },
  { code: "sv", name: "Swedish", nativeName: "Svenska", dir: "ltr" },
  { code: "sw", name: "Swahili", nativeName: "Kiswahili", dir: "ltr" },
  { code: "am", name: "Amharic", nativeName: "አማርኛ", dir: "ltr" },
];

export const SUPPORTED_LOCALES = LOCALES.map((l) => l.code);

const LOCALE_BY_LOWER = new Map(LOCALES.map((l) => [l.code.toLowerCase(), l]));
const RTL_SET = new Set(LOCALES.filter((l) => l.dir === "rtl").map((l) => l.code));

// key: [zh-TW, en]。{名稱} 為變數插槽。
export const STRINGS = {
  "app.loading": ["載入中⋯", "Loading…"],
  "app.sourceLink": ["原始碼", "Source"],
  "app.badUrl": ["網址不正確。", "This link is not valid."],
  "app.notFound": [
    "找不到這場討論。它可能已被刪除，或這是另一個站點的連結。",
    "This conversation wasn't found here. It may have been deleted, or this link belongs to a different site.",
  ],
  "nav.zhName": ["口袋審議", ""],
  "app.altBanner": ["這場討論有另一個語言版本，點此前往", "This conversation is also available in another language. Open it"],
  "app.altBannerExternal": [
    "這場討論有另一個語言版本（外部網站：{host}），點此前往",
    "This conversation is also available in another language (external site: {host}). Open it",
  ],
  "app.switchLang": ["切換語言", "Switch language"],
  "app.copyManual": ["請手動複製：", "Copy manually:"],

  // 參與頁
  "p.title": ["參與討論", "Join the conversation"],
  "p.loadFail": ["無法載入這場討論", "Couldn't load this conversation"],
  "p.agree": ["同意", "Agree"],
  "p.disagree": ["不同意", "Disagree"],
  "p.pass": ["略過／不確定", "Pass / Unsure"],
  "p.progress": ["已投 {voted} / {total} 則", "Voted on {voted} of {total}"],
  "p.progressNote": [
    "投過的意見不會再出現；每一票都會即時更新意見地圖。",
    "Statements you've voted on won't repeat; every vote updates the map instantly.",
  ],
  "p.doneTitle": ["目前的意見你都投完了。", "You've voted on everything for now."],
  "p.doneHint": ["有人提出新意見時，回到這頁就能繼續投。", "Come back any time — new statements may appear."],
  "p.seeReport": ["看意見地圖與結果", "See the opinion map"],
  "p.checkAgain": ["看看有沒有新意見", "Check for new statements"],
  "p.submitTitle": ["提出你自己的意見", "Add your own statement"],
  "p.submitHint": [
    "寫一句大家可以「同意」或「不同意」的完整想法（280 字內）。一次一個想法，避免問句。",
    "Write one complete idea others can agree or disagree with (280 characters max). One idea at a time; avoid questions.",
  ],
  "p.submitPlaceholder": [
    "例：比起新計畫，我們更該先把現有的事情做穩。",
    "e.g., Before starting new projects, we should stabilize what we already run.",
  ],
  "p.submitButton": ["送出意見", "Submit"],
  "p.submitApproved": ["已送出！大家現在就能對你的意見投票。", "Submitted! Everyone can now vote on your statement."],
  "p.submitPending": ["已送出，主持人核准後就會開放投票。", "Submitted — it will open for voting once the host approves it."],
  "p.submitFail": ["送出失敗：{msg}", "Couldn't submit: {msg}"],
  "p.voteFail": ["投票失敗：{msg}", "Vote failed: {msg}"],
  "p.closed": ["這場討論已結束，結果仍然可以看。", "This conversation has ended; the results remain viewable."],
  "p.footerAnon": [
    "匿名參與：瀏覽器的 localStorage 會保存你的隨機代號、本機投票紀錄與待同步的離線投票，用來避免重複計票與計算即時地圖位置。",
    "Participation is anonymous: your browser's localStorage stores a random code, your local vote history, and queued offline votes to prevent double counting and place you on the live map.",
  ],
  "p.openDataNotice": [
    "本場討論已開啟公開資料：你的匿名投票紀錄與已核准意見將開放任何人下載（不含個人身分資訊）。",
    "Public data export is enabled: your anonymized votes and approved statements will be publicly downloadable (without personal identity).",
  ],
  "p.verifyPrompt": ["請先完成人機驗證以送出投票。", "Please complete the verification check to submit your votes."],
  "p.verifyFailed": ["驗證未完成，請重試。", "Verification didn't complete. Please try again."],
  "p.verifyExpired": ["驗證已逾時，請重新驗證。", "Verification expired. Please verify again."],
  "p.clearLocalVotes": ["清除本機投票紀錄", "Clear local votes"],
  "p.clearLocalVotesConfirm": ["再次點擊以確認清除", "Click again to confirm clearing"],
  "p.clearLocalVotesDone": ["已清除此瀏覽器的本機投票紀錄。", "Cleared local vote history from this browser."],
  "p.footerReport": ["結果頁", "Results"],
  "p.showOriginal": ["顯示原文", "Show original"],
  "p.showTranslation": ["顯示譯文", "Show translation"],
  "p.translatedFrom": ["譯自 {lang}", "Translated from {lang}"],
  "p.translating": ["翻譯中⋯", "Translating…"],
  "p.syncSaved": ["所有投票已儲存", "All votes saved"],
  "p.syncSyncing": ["正在同步 {n} 筆投票⋯", "Syncing {n} votes…"],
  "p.syncRetrying": ["已暫存於本機；重試中⋯", "Saved locally; retrying…"],
  "p.rateLimited": ["送出過於頻繁，請稍候再試。", "You're submitting a bit too fast. Please wait a moment and try again."],
  "p.duplicateStatement": ["已有相似的意見。", "A similar statement already exists."],
  "p.modUnsafe": [
    "此意見可能違反友善與安全準則，無法公開。",
    "This statement could not be published because it may violate civility or safety guidelines.",
  ],
  "p.modPiiPromo": [
    "此意見疑似包含個人聯絡資訊、連結或廣告內容，無法公開。",
    "This statement could not be published because it appears to contain personal contact info, links, or promotional content.",
  ],
  "p.modOffTopic": [
    "此意見似乎與本場審議主題無關，無法公開。",
    "This statement could not be published because it appears off-topic for this deliberation.",
  ],
  "p.modUnclear": [
    "請提出一句清晰明確、他人能選擇同意或不同意的主張。",
    "Please write a single clear statement that others can Agree or Disagree with.",
  ],
  "p.submissionsPaused": ["現場活動期間暫停提出新意見，你可以繼續為所有意見投票。", "New statement submissions are paused during the live session — you can keep voting on all statements."],

  // 結果頁
  "r.title": ["結果", "Results"],
  "r.loadFail": ["無法載入結果", "Couldn't load the results"],
  "r.participants": ["參與者", "Participants"],
  "r.votes": ["票", "Votes"],
  "r.statements": ["意見", "Statements"],
  "r.groups": ["意見群", "Opinion groups"],
  "r.aiTitle": ["目前看見什麼", "What we're seeing"],
  "r.aiLoading": ["AI 正在歸納審議共識與群體畫像⋯", "AI is analyzing deliberation consensus and group perspectives…"],
  "r.aiPending": ["AI 正在背景分析多方觀點與議題焦點，請稍候⋯", "AI is analyzing deliberation perspectives in the background…"],
  "r.aiUnavailable": ["AI 綜整暫時無法提供，量化意見地圖與投票數據不受影響。", "AI synthesis is temporarily unavailable. Quantitative map and voting data remain fully accessible."],
  "r.aiInsufficient": ["尚未形成足夠分群以進行 AI 跨群綜整（需 4 人以上且 2 群以上）。", "Not enough participant clustering yet for AI synthesis (requires 4+ participants and 2+ groups)."],
  "r.aiModelTag": ["AI 綜整 · Gemma 4 26B", "AI synthesis · Gemma 4 26B"],
  "r.aiModelDeterministic": ["統計摘要", "Statistical summary"],
  "r.aiGeneratedAt": ["生成於 {time}", "Generated at {time}"],
  "r.aiStale": ["先前分析快照（意見已更新）", "Previous snapshot (statements updated)"],
  "r.aiStaleNotice": [
    "自上次分析產出後已有新投票或意見，下方先展示最新分析快照，系統將隨討論進展自動更新：",
    "New votes or statements have been added since the last analysis. Showing the latest snapshot while the next refresh queues within a few minutes:",
  ],
  "r.provenance": [
    "依據 {s} 則意見、{v} 票、{p} 位參與者之數據分析",
    "Based on {s} statements, {v} votes, {p} participants at generation time",
  ],
  "r.evidenceQuote": ["引用意見", "Cited statement"],
  "r.clearFilter": ["清除篩選", "Clear filter"],
  "r.backToAll": ["顯示全部意見", "Show all statements"],
  "r.filterByTheme": ["看此主題意見", "View statements"],
  "r.themesTitle": ["依主題篩選", "Filter by theme"],
  "r.themesHint": ["選一個主題，只查看相關意見與投票分布。", "Choose a theme to show only its statements and voting breakdowns."],
  "r.allThemes": ["全部主題", "All themes"],
  "r.themeStatements": ["{n} 則意見", "{n} statements"],
  "r.deepAnalysisTitle": ["深入理解這場討論", "Explore this conversation"],
  "r.deepAnalysisHint": ["查看主題、跨群共識、關鍵張力與推進問題", "See common ground, tensions, themes, and bridging questions"],
  "r.consensusTensionTitle": ["共識、張力與推進問題", "Common ground, tensions & next questions"],
  "r.commonGroundSubtitle": ["跨群共識與共同價值", "Cross-group common ground"],
  "r.tensionsSubtitle": ["群間分歧與推進對話提問", "Differences in perspective & bridging questions"],
  "r.tensionsHint": ["立場差異最顯著的張力所在，以及有助於促進共識的對話切入點。", "Where perspectives diverge most strongly, alongside constructive questions to bridge the divide."],
  "r.tensionsEmpty": ["目前各意見群體間尚未形成顯著的張力或對立焦點。", "No significant cross-group tensions identified yet."],
  "r.groupPerspective": ["第 {label} 群觀點：", "Group {label} perspective:"],
  "r.bridgingQuestionLabel": ["匯聚型提問：", "Bridging question: "],
  "r.groupPortraitsTitle": ["各群視角畫像", "Group Perspective Portraits"],
  "r.mapTitle": ["意見地圖", "Opinion map"],
  "r.mapHint": [
    "每個點是一位參與者：投票越相似的人靠得越近，顏色代表想法相近的群。投票數還不夠的參與者暫時不會出現。",
    "Each dot is one participant: the more similarly two people voted, the closer they sit, and colors mark groups of like-minded voters. Participants with too few votes yet don't appear.",
  ],
  "r.mapEmpty": ["投票的人夠多之後，這裡會長出意見地圖。", "The map appears once enough people have voted."],
  "r.mapDownsampled": ["地圖顯示 {shown} / {total} 位參與者", "Showing {shown} of {total} participants on map"],
  "r.youNote": ["標著「你」的深色圓點，就是你的位置。", "The dark dot labeled \"You\" is where you are."],
  "r.consensusTitle": ["共通點", "Common ground"],
  "r.consensusHint": [
    "各群對這些意見傾向同一邊，也就是不同立場之間的共通點。",
    "Statements every group leans the same way on — what people share despite their differences.",
  ],
  "r.consensusEmpty": ["還沒有跨群共識的意見（或投票數還不夠）。", "No common ground yet (or not enough votes)."],
  "r.tiedMore": ["另有 {n} 則同分", "{n} more with the same score"],
  "r.tiedHint": [
    "每份清單最多先列五則；同分時，較早提出的排在前面。",
    "Each list starts with up to five. When scores tie, earlier statements come first.",
  ],
  "r.bridgingSubtitle": ["橋接排序", "Bridging rank"],
  "r.bridgingHint": [
    "扣掉立場軸之後仍然被同意的陳述排在前面：同樣的同意率，被單一陣營撐起來的會往後掉。方法與 Community Notes、Agora 的 bridging-based ranking 同源。",
    "Statements still agreed with after the opinion axis is factored out rank first: at the same raw agreement, a statement carried by one camp drops. Same family of method as Community Notes and Agora bridging-based ranking.",
  ],
  "r.bridgingEmpty": ["納入分群的人還不夠（至少 4 人），還算不出橋接排序。", "Not enough clustered participants yet (at least 4) to compute a bridging rank."],
  "r.bridgingScore": ["橋接 {score}", "Bridging {score}"],
  "r.bridgingPolarity": ["極化 {polarity}%", "Polarized {polarity}%"],
  "r.mostlyAgree": ["多數同意", "Mostly agree"],
  "r.mostlyDisagree": ["多數不同意", "Mostly disagree"],
  "r.groupsTitle": ["各群在意什麼", "What each group cares about"],
  "r.groupsHint": [
    "這些意見最能區分這個群和其他群（差異經過統計檢定確認）。",
    "The statements that most distinguish each group from the others (statistically tested).",
  ],
  "r.groupsEmpty": ["4 人以上投夠票之後，投票的分歧若勝過運氣，就會自動分出意見群體。", "Once 4+ people have voted enough, groups appear if their votes divide them more than luck would."],
  "r.singleGroup": ["尚未形成可區分的意見群體，所有達標者以一個大群呈現；這不代表每則意見都一致同意。", "No distinguishable opinion groups have formed. All eligible participants are shown as one group; this does not imply unanimous agreement on every statement."],
  "r.groupLabel": ["第 {label} 群 · {size} 人", "Group {label} · {size} people"],
  "r.groupChip": ["第 {label} 群 · {size}", "Group {label} · {size}"],
  "r.you": ["你", "You"],
  "r.repLine": ["{p}% {dir}（其他群的 {x} 倍）", "{p}% {dir} ({x}× the other groups)"],
  "r.agreeWord": ["同意", "agree"],
  "r.disagreeWord": ["不同意", "disagree"],
  "r.groupNone": ["還沒有顯著的代表性意見。", "No distinctive statements yet."],
  "r.groupTooSmall": ["人數過少，為保護匿名性，不顯示這一群的投票統計與代表性意見。", "Too few people in this group; its vote statistics and distinctive statements are withheld to protect anonymity."],
  "r.allTitle": ["全部意見", "All statements"],
  "r.allHint": ["所有經審核通過的意見陳述及其全體投票分布。", "All approved statements and their overall voting distributions."],
  "r.allEmpty": ["還沒有意見。", "No statements yet."],
  "r.counts": [
    "{ap}% 同意（{a}）· {dp}% 不同意（{d}）· 略過 {p}",
    "{ap}% agree ({a}) · {dp}% disagree ({d}) · {p} pass",
  ],
  "r.participate": ["去投票", "Vote now"],
  "r.refresh": ["重新整理結果", "Refresh"],
  "r.computedAt": [
    "最後更新：{time}（已有 {n} 人投滿 {m} 則、進入地圖）",
    "Last updated {time} ({n} participants with {m}+ votes are on the map)",
  ],
  "r.methodNote": ["分群方法說明", "How the clustering works"],
  "r.exportTitle": ["資料與其他工具", "Data & other tools"],
  "r.exportSummary": ["下載匿名資料，或交給其他工具繼續分析", "Download anonymized data or continue in another tool"],
  "r.exportComments": ["下載 comments.csv", "Download comments.csv"],
  "r.exportTttc": ["下載 tttc.csv", "Download tttc.csv"],
  "r.exportStatements": ["下載 statements.csv", "Download statements.csv"],
  "r.exportVotes": ["下載 votes.csv", "Download votes.csv"],
  "r.exportTttcNote": [
    "tttc.csv 是 Talk to the City 的匯入格式（id,interview,comment），只含已核准意見，來源以 host 與 pN 匿名代號標記。",
    "tttc.csv is the Talk to the City import format (id,interview,comment): approved statements only, sources marked as host or the anonymized pN participant codes.",
  ],
  "r.exportTttcLink": ["Talk to the City →", "Talk to the City →"],
  "r.exportWorkbenchNote": [
    "statements.csv 與 votes.csv 是 delib 資料工作台的輸入，可在瀏覽器內驗證後轉成 TTTC 或 Agora 格式，或整理成公開成果收據。",
    "statements.csv and votes.csv feed the delib data workbench, which validates them in the browser and converts to TTTC or Agora formats or a public result receipt.",
  ],
  "r.exportWorkbench": ["delib 資料工作台 →", "delib data workbench →"],
  "r.exportNote": [
    "與 pol.is 報告頁匯出的 comments.csv 同格式，可直接上傳到 AI 意見綜整工具；作者欄以流水號匿名化。",
    "Same format as the comments.csv from a pol.is report, ready for AI sensemaking tools; authors are anonymized as sequence numbers.",
  ],
  "r.exportSensemaker": ["試試 vTaiwan Sensemaker →", "Try vTaiwan Sensemaker →"],
  "r.translationNotice": ["部分內容已翻譯為目前語言，可點擊切換查看原文。", "Some statements are translated into your selected language; toggle to inspect originals."],
  "r.translatingSummary": ["翻譯摘要中…", "Translating summary…"],
  "r.translatedNotice": ["譯自 {lang}", "Translated from {lang}"],
  "r.showOriginal": ["顯示原文", "Show original"],
  "r.showTranslation": ["顯示譯文", "Show translation"],
  "r.presentMode": ["簡報模式", "Present mode"],
  "r.exitPresentMode": ["退出簡報模式", "Exit present mode"],
  "r.stageMap": ["意見地圖", "Map"],
  "r.stageTensions": ["張力與提問", "Tensions"],
  "r.stageBridging": ["橋接排序", "Bridging"],
  "r.stageSummary": ["重點綜整", "Summary"],
  "r.stageAll": ["全部意見", "All cards"],
  "r.presentPrev": ["上一步", "Prev"],
  "r.presentNext": ["下一步", "Next"],
  "r.presentDark": ["深色", "Dark"],
  "r.presentLight": ["淺色", "Light"],
  "r.spotlightClose": ["關閉", "Close"],
  "r.votesTotal": ["共 {n} 票", "{n} votes"],
  "r.tallyShort": ["{a} 同意 · {d} 不同意 · {p} 略過／{n}", "{a} agree · {d} disagree · {p} pass / {n}"],
  "r.passWord": ["略過", "pass"],
  "r.tensionsPage": ["第 {page}／{total} 頁", "Page {page} of {total}"],
  "r.onMap": ["{n} 人入圖", "{n} on map"],
  "r.diverseTensionsTitle": ["多元張力光譜", "Diverse tension spectrum"],
  "r.diverseTensionsHint": [
    "不依賴分群切塊，以 DiverseBJR (arXiv:2602.15439) 挑出互不重複的分歧立場，與跨群共識互補。",
    "Selected directly from contested statements via DiverseBJR (arXiv:2602.15439) without cluster slicing, complementing uncommon ground.",
  ],
  "r.diverseTensionsCoverage": [
    "精選 {count} 則立場 · 涵蓋 {pct}%（{covered}／{total} 人）",
    "{count} stances · covers {pct}% ({covered}/{total} placed)",
  ],
  "r.stanceAgree": ["同意立場 · {pct}%", "Agree stance · {pct}%"],
  "r.stanceDisagree": ["不同意立場 · {pct}%", "Disagree stance · {pct}%"],

  // 互動意見地圖與即時群組檢視
  "m.liveTitle": ["即時意見地圖", "Live opinion map"],
  "m.fullReport": ["完整報告", "Full report"],
  "m.interactHint": [
    "點選群組查看該群摘要；回到「罕見共識」可同時瀏覽跨群共識與多元張力。",
    "Click a group to inspect its summary, or return to Uncommon Ground for both shared principles and diverse tensions.",
  ],
  "m.uncommonGround": ["罕見共識", "Uncommon ground"],
  "m.diverseTensions": ["多元張力", "Diverse tensions"],
  "m.uncommonHint": [
    "不同立場群組之間依然共同認同的原則與意見。",
    "Principles and statements shared across otherwise divided groups.",
  ],
  "m.backToUncommon": ["回到罕見共識", "Show uncommon ground"],
  "m.yourGroup": ["你的群組", "Your group"],
  "m.voteToAppear": [
    "投下第一票後，地圖會即時顯示「你」所在的位置。",
    "Cast a vote to see where you land on the map.",
  ],
  "m.youTentative": [
    "已依你目前的 {voted} 票暫時定位在第 {label} 群（繼續投票會即時移動）。",
    "Early placement in Group {label} after {voted} vote(s) — keeps updating live as you vote.",
  ],
  "m.youCluster": [
    "你的位置在第 {label} 群（已投 {voted} 票）。",
    "You are placed in Group {label} ({voted} votes).",
  ],

  // 管理頁
  "a.title": ["管理頁", "Host controls"],
  "a.manage": ["管理：{title}", "Hosting: {title}"],
  "a.needToken": [
    "需要管理金鑰。請貼上建立討論時取得的管理連結或 32 碼金鑰：",
    "A host key is required. Paste the admin link (or the 32-character key) you received when creating the conversation:",
  ],
  "a.tokenPlaceholder": ["管理連結或金鑰", "Admin link or key"],
  "a.enter": ["進入管理", "Enter"],
  "a.badToken": ["看不出金鑰格式（應為 32 碼十六進位）。", "That doesn't look like a key (expected 32 hex characters)."],
  "a.invalidToken": ["金鑰無效或已失效。", "This key is not valid."],
  "a.shareTitle": ["分享連結", "Share links"],
  "a.participateLink": ["參與連結", "Participation link"],
  "a.reportLink": ["結果頁", "Results page"],
  "a.adminLink": ["管理連結（含金鑰，只給共同主持人）", "Admin link (includes the key — co-hosts only)"],
  "a.cohostAccessTitle": ["共同主持人管理連結（含金鑰）", "Co-host admin link (contains secret key)"],
  "a.cohostAccessHint": ["預設遮蔽，避免螢幕分享時外洩", "Hidden by default to stay safe during screen sharing"],
  "a.adminLinkMaskNote": [
    "可先直接點「複製」而不顯示金鑰；僅在未投影或未分享螢幕時才點「顯示」。",
    "You can copy the admin link without revealing the key on screen. Only reveal it when you are not projecting or screen-sharing.",
  ],
  "a.revealAdminLink": ["顯示金鑰連結", "Reveal link"],
  "a.hideAdminLink": ["隱藏金鑰連結", "Hide link"],
  "a.copyAdminLink": ["複製管理連結", "Copy admin link"],
  "a.copy": ["複製", "Copy"],
  "a.copied": ["已複製", "Copied"],
  "a.statusTitle": ["討論狀態", "Conversation status"],
  "a.settingsTitle": ["進階設定", "Advanced settings"],
  "a.settingsHint": ["調整投稿審核、資料公開與其他語言版本", "Adjust moderation, data access, and another-language links"],
  "a.settingOpen": ["開放投票中（取消勾選即結束討論）", "Voting open (untick to close the conversation)"],
  "a.settingAutoApprove": ["新意見直接公開（否則需你核准）", "New statements publish immediately (otherwise you approve each one)"],
  "a.settingAllowSubmissions": ["開放參與者提出意見", "Participants can add statements"],
  "a.settingAltUrl": [
    "另一語言版本的連結（選填，會顯示在參與與結果頁）",
    "Link to another-language version (optional; shown on the participate and results pages)",
  ],
  "a.settingOpenData": ["公開資料下載（任何人可下載匿名化 CSV）", "Public data export (anyone can download the anonymized CSV)"],
  "a.aiModeration": ["AI 審核（Clef + Clairic）", "AI moderation (Clef + Clairic)"],
  "a.aiModOff": ["關閉（依自動或人工核准設定）", "Off (use manual or auto-approve setting)"],
  "a.aiModAssist": ["AI 預檢 + 人工審查", "AI pre-screen + human review"],
  "a.aiModAuto": ["嚴格 AI 自動把關 + 31 語系自動翻譯", "Strict AI auto-gate + 31-lang auto-translate"],
  "a.saved": ["已儲存。", "Saved."],
  "a.saveFail": ["儲存失敗：{msg}", "Couldn't save: {msg}"],
  "a.pendingTitle": ["待核准意見（{n}）", "Waiting for approval ({n})"],
  "a.pendingEmpty": ["沒有待核准的意見。", "Nothing waiting for approval."],
  "a.approve": ["核准", "Approve"],
  "a.reject": ["退回", "Reject"],
  "a.unpublish": ["下架", "Unpublish"],
  "a.republish": ["重新上架", "Republish"],
  "a.actionFail": ["操作失敗：{msg}", "Action failed: {msg}"],
  "a.seedTitle": ["新增種子意見", "Add a seed statement"],
  "a.seedPlaceholder": ["以主持人身分加入一句意見（直接公開）", "Add a statement as the host (publishes immediately)"],
  "a.seedAdd": ["加入", "Add"],
  "a.seedFail": ["新增失敗：{msg}", "Couldn't add: {msg}"],
  "a.allTitle": ["全部意見", "All statements"],
  "a.allSummary": ["查看已公開、待核准與已退回的完整清單", "Review the full published, pending, and rejected list"],
  "a.statusApproved": ["公開中", "Published"],
  "a.statusPending": ["待核准", "Pending"],
  "a.statusRejected": ["已退回", "Rejected"],
  "a.countsSeed": ["同意 {a} · 不同意 {d} · 略過 {p}{seed}", "Agree {a} · Disagree {d} · Pass {p}{seed}"],
  "a.seedMark": [" · 種子", " · seed"],
  "a.exportTitle": ["資料與整合", "Data & integrations"],
  "a.exportSummary": ["下載匿名資料，或連接分析工具與 AI 助手", "Download anonymized data or connect analysis tools and AI assistants"],
  "a.exportComments": ["下載 comments.csv（pol.is 格式）", "Download comments.csv (pol.is format)"],
  "a.exportStatements": ["下載意見清單 CSV", "Download statements.csv"],
  "a.exportVotes": ["下載投票紀錄 CSV（匿名化）", "Download votes.csv (anonymized)"],
  "a.exportNote": [
    "comments.csv 與 pol.is 報告頁匯出的同格式，可直接上傳 vTaiwan Sensemaker 做 AI 意見綜整（開啟「公開資料下載」後，結果頁也會出現下載鈕）；投票紀錄以 p1、p2⋯ 匿名化，可交給任何分析工具（例如 red-dwarf）交叉驗證。",
    "comments.csv matches the pol.is report export and can go straight into vTaiwan Sensemaker for AI-assisted synthesis (with public data export on, the report page shows the download too); votes are anonymized as p1, p2, … and work with external analysis tools (e.g. red-dwarf).",
  ],
  "a.mcpTitle": ["連接 AI 助手（MCP）", "Connect an AI assistant (MCP)"],
  "a.mcpHint": [
    "進階使用者可以讓支援 MCP 的 AI 助手讀取公開結果或協助主持；一般使用完全不需要設定。",
    "Advanced users can let an MCP-capable AI assistant read public results or help host; ordinary use requires no setup.",
  ],
  "a.mcpDocs": ["查看 MCP 設定與權限說明 →", "Read the MCP setup and permissions guide →"],
  "a.footerNote": [
    "管理金鑰只存在此分頁的 sessionStorage，關閉分頁即清除。",
    "The host key lives only in this tab's sessionStorage and is cleared when the tab closes.",
  ],
  "a.statsParticipants": ["參與者", "Participants"],
  "a.statsVotes": ["投票數", "Votes"],
  "a.statsApproved": ["公開中", "Published"],
  "a.statsPending": ["待核准", "Pending"],
  "a.statsRejected": ["已退回", "Rejected"],
  "a.statsShards": ["投票分片", "Shards"],
  "a.statsMathAt": ["地圖更新", "Map updated"],
  "a.statsSynthesis": ["AI 綜整", "AI synthesis"],
  "a.statsNever": ["尚未計算", "Not yet"],
  "a.autoRefresh": ["自動更新（每 10 秒）", "Auto-refresh (10s)"],
  "a.searchPlaceholder": ["搜尋意見內容⋯", "Filter statements…"],
  "a.selectAll": ["全選顯示項目", "Select all visible"],
  "a.approveSelected": ["核准所選", "Approve selected"],
  "a.rejectSelected": ["退回所選", "Reject selected"],
  "a.nearDuplicate": ["疑似重複", "Near-duplicate"],
  "a.regenSynthesis": ["重新產生 AI 綜整", "Regenerate AI synthesis"],
  "a.regenQueued": ["已排入重新綜整佇列。", "AI synthesis refresh queued."],
  "a.bulkFail": ["批次操作失敗：{msg}", "Bulk action failed: {msg}"],
  "a.shortcutsHint": ["快捷鍵：j/k 移動、a 核准、r 退回", "Shortcuts: j/k navigate · a approve · r reject"],
  "a.downloadQr": ["下載 QR Code（SVG）", "Download QR (SVG)"],
  "a.liveVoteOnlyOn": ["切換為現場純投票模式", "Switch to Live Vote-Only Mode"],
  "a.liveVoteOnlyOff": ["恢復開放參與者提案", "Resume Participant Submissions"],

  // 公開議題列表
  "x.navLink": ["大家的議題", "Community topics"],
  "x.title": ["大家的議題", "Community topics"],
  "x.lede": [
    "這裡列出在這個公用站上、建立者選擇公開資料的討論。點進去就能投票，不用註冊。",
    "Conversations hosted here whose creators chose to make the data public. Open one and vote — no sign-up.",
  ],
  "x.disclaimerTitle": ["這些議題不是站方建立的", "These topics were not created by the site operator"],
  "x.disclaimer": [
    "每一場討論都由使用這個公用站的人自己發起，題目、說明與意見都出自發起人與參與者，不代表站方的立場，也未經站方查證或背書。出現騷擾、仇恨言論、違法內容、洩露個資或灌票操弄時，站方會依行為準則直接下架，不另行通知。",
    "Every conversation here was started by whoever used this public site. The topics, descriptions, and statements come from those people, not from the site operator, and are neither vetted nor endorsed. Conversations involving harassment, hate speech, illegal content, exposure of personal data, or coordinated manipulation are taken down under the Code of Conduct without prior notice.",
  ],
  "x.cocLink": ["讀行為準則", "Read the Code of Conduct"],
  "x.reportLink": ["回報違規議題", "Report a violation"],
  "x.searchPlaceholder": ["搜尋題目或說明", "Search topics and descriptions"],
  "x.searchButton": ["搜尋", "Search"],
  "x.filterLabel": ["狀態", "Status"],
  "x.filterAll": ["全部", "All"],
  "x.filterOpen": ["進行中", "Open"],
  "x.filterClosed": ["已結束", "Closed"],
  "x.statusOpen": ["進行中", "Open"],
  "x.statusClosed": ["已結束", "Closed"],
  "x.total": ["共 {n} 場討論", "{n} conversations"],
  "x.totalFiltered": ["符合「{q}」的有 {n} 場", "{n} conversations match \u201c{q}\u201d"],
  "x.empty": ["目前沒有符合的議題。", "No conversations match yet."],
  "x.emptyHint": [
    "建立討論時展開「調整審核與資料設定」、勾選「公開資料下載」，討論就會出現在這份列表。",
    "To appear in this list, open \u201cAdjust moderation and data settings\u201d when creating a conversation and tick \u201cPublic data export\u201d.",
  ],
  "x.loadFail": ["無法載入議題列表", "Couldn\u2019t load the list"],
  "x.loadMore": ["看更多", "Load more"],
  "x.join": ["加入投票", "Join"],
  "x.report": ["看意見地圖", "See the map"],
  "x.created": ["{date} 建立", "Created {date}"],
  "x.noDescription": ["（發起人沒有寫說明）", "(no description given)"],
  "x.createTitle": ["你也可以開一場", "Start your own"],
  "x.createHint": [
    "寫一個題目、幾句種子意見，一分鐘就能開始收集大家的想法。",
    "Write a question and a few seed statements — you can be collecting views within a minute.",
  ],
  "x.createButton": ["一鍵發起", "Start in one step"],
};

export function normalizeLocale(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replaceAll("_", "-").toLowerCase();
  if (!cleaned) return null;

  if (cleaned === "zh") return "zh-TW";
  const exact = LOCALE_BY_LOWER.get(cleaned);
  if (exact) return exact.code;

  if (cleaned.startsWith("zh-")) {
    if (cleaned.includes("hant") || cleaned.includes("-tw") || cleaned.includes("-hk") || cleaned.includes("-mo")) {
      return "zh-TW";
    }
    if (cleaned.includes("hans") || cleaned.includes("-cn") || cleaned.includes("-sg") || cleaned.includes("-my")) {
      return "zh-CN";
    }
    return "zh-TW";
  }

  const base = cleaned.split("-")[0];
  if (base === "zh") return "zh-TW";
  if (base === "pt") return "pt-BR";
  if (base === "fil") return "tl";
  if (base === "iw") return "he";
  if (base === "in") return "id";

  const baseMatch = LOCALE_BY_LOWER.get(base);
  return baseMatch ? baseMatch.code : null;
}

export function isRtl(code) {
  const canonical = normalizeLocale(code);
  return canonical ? RTL_SET.has(canonical) : false;
}

export function currentLang() {
  const fromQuery = typeof location !== "undefined" ? new URLSearchParams(location.search).get("lang") : null;
  const queryMatched = normalizeLocale(fromQuery);
  if (queryMatched) {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, queryMatched);
    } catch {
      /* ignore */
    }
    return queryMatched;
  }
  try {
    const stored = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    const storedMatched = normalizeLocale(stored);
    if (storedMatched) return storedMatched;
  } catch {
    /* ignore */
  }
  const navList =
    typeof navigator !== "undefined"
      ? Array.isArray(navigator.languages) && navigator.languages.length > 0
        ? navigator.languages
        : typeof navigator.language === "string"
          ? [navigator.language]
          : []
      : [];
  for (const candidate of navList) {
    const matched = normalizeLocale(candidate);
    if (matched) return matched;
  }
  if (typeof location !== "undefined" && (location.pathname === "/en" || location.pathname.startsWith("/en/"))) {
    return "en";
  }
  if (navList.length > 0) return "en";
  return "zh-TW";
}

let lang = currentLang();
const loadedLocales = new Map();
const pendingLoads = new Map();

export async function initI18n(forcedLang) {
  const next = forcedLang ? normalizeLocale(forcedLang) || "en" : currentLang();
  lang = next;
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang;
    document.documentElement.dir = isRtl(lang) ? "rtl" : "ltr";
  }
  if (lang !== "zh-TW" && lang !== "en" && !loadedLocales.has(lang) && typeof fetch === "function") {
    if (!pendingLoads.has(lang)) {
      const target = lang;
      pendingLoads.set(
        target,
        fetch(`/locales/${target}.json`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (data && typeof data === "object" && !Array.isArray(data)) {
              loadedLocales.set(target, data);
            }
          })
          .catch(() => {
            /* graceful fallback to en */
          })
          .finally(() => {
            pendingLoads.delete(target);
          }),
      );
    }
    await pendingLoads.get(lang);
  }
  if (typeof document !== "undefined") {
    applyI18n(document);
  }
  return lang;
}

export function t(key, vars = {}) {
  const entry = STRINGS[key];
  let text;
  if (lang === "zh-TW") {
    text = entry ? entry[0] : key;
  } else if (lang === "en") {
    text = entry ? entry[1] : key;
  } else {
    const dict = loadedLocales.get(lang);
    if (dict && typeof dict[key] === "string") {
      text = dict[key];
    } else {
      text = entry ? entry[1] ?? entry[0] : key;
    }
  }
  for (const [name, value] of Object.entries(vars)) {
    const replacement = String(value);
    text = text.replaceAll(`{${name}}`, () => replacement);
  }
  return text;
}

export function applyI18n(root = typeof document !== "undefined" ? document : null) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang;
    document.documentElement.dir = isRtl(lang) ? "rtl" : "ltr";
  }
  if (!root) return;
  for (const el of root.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) {
    el.setAttribute("placeholder", t(el.dataset.i18nPlaceholder));
  }
  for (const el of root.querySelectorAll("[data-i18n-aria-label]")) {
    el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
  }
  const home = typeof document !== "undefined" ? document.getElementById("home-link") : null;
  if (home) home.href = lang === "zh-TW" || lang === "zh-CN" ? "/" : "/en";
}

/** 在指定節點掛上多語系下拉選單 */
export function mountLangSwitch(node) {
  if (!node || typeof document === "undefined") return;
  node.replaceChildren();
  const select = document.createElement("select");
  select.className = "lang-select";
  select.setAttribute("aria-label", t("app.switchLang"));
  for (const entry of LOCALES) {
    const option = document.createElement("option");
    option.value = entry.code;
    option.textContent = entry.nativeName;
    if (entry.code === lang) option.selected = true;
    select.append(option);
  }
  select.addEventListener("change", () => {
    const next = normalizeLocale(select.value) || "en";
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
    const url = new URL(location.href);
    url.searchParams.set("lang", next);
    location.href = url.toString();
  });
  node.append(select);
}

export { lang };
