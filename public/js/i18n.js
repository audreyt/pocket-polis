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
  "r.printMode": ["列印模式", "Print mode"],
  "r.exitPrintMode": ["退出列印模式", "Exit print mode"],
  "r.printQrTarget": ["QR code 指向", "QR code destination"],
  "r.printQrVote": ["投票頁", "Voting page"],
  "r.printQrReport": ["報告頁", "Report page"],
  "r.printReport": ["列印／另存 PDF", "Print or save as PDF"],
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

  // 首頁與建立討論
  "h.pageTitle": [
    "Pocket Polis 口袋審議 — 讓你可以隨時發起審議的口袋工具",
    "Pocket Polis — a pocket tool for deliberation, anytime",
  ],
  "h.metaDescription": [
    "Pocket Polis（口袋審議）是由 AI Agent 設計打造的輕量版 Polis：大家丟出意見、互相投票，意見地圖即時顯示分歧與共識。一鍵發起，不用註冊、不用架網站。",
    "Pocket Polis is a lightweight Polis designed and built by AI agents: people share views and vote on each other's, while a live opinion map shows where the group splits — and where it agrees. Start in one step; no sign-ups, no website to run.",
  ],
  "h.guide": ["實務指南", "Facilitator guide"],
  "h.demo": ["示範", "Demo"],
  "h.selfHost": ["自己架一個", "Host your own"],
  "h.heroLine1": ["把審議，", "Deliberation,"],
  "h.heroLine2": ["放進你的口袋", "in your pocket"],
  "h.tagline": ["讓你可以隨時發起審議的口袋工具", "A pocket tool for starting deliberation, anytime."],
  "h.lede": [
    "一句話就可以請 AI Agent 幫你搞定的輕量版 <a1>Polis</a1>，且不需要煩惱伺服器（謝謝 Cloudflare）。自動匯集群眾意見，馬上畫出<strong>意見地圖</strong>。按一下就可以開始。",
    "A lightweight <a1>Polis</a1> your AI agent can set up from a single prompt, with no servers to worry about (thanks, Cloudflare). It gathers everyone's views and maps them instantly. One click to start.",
  ],
  "h.browseTopics": ["看大家的議題", "Browse community topics"],
  "h.seeDemo": ["先看示範", "See the demo"],
  "h.check1": ["不用註冊", "No sign-ups"],
  "h.check2": ["匿名參與、無追蹤", "Anonymous, no tracking"],
  "h.check3": ["開源 MIT", "Open source (MIT)"],
  "h.check4": ["資料可整包帶走", "Your data is exportable"],
  "h.figGroupB": ["B 群 · 39", "Group B · 39"],
  "h.figGroupA": ["A 群 · 47", "Group A · 47"],
  "h.figCommon": ["跨群共識 · Common ground", "Common ground"],
  "h.figStatement": ["重要決定應該提前一週公告", "Announce big decisions a week ahead"],
  "h.figAgree": ["83% 同意", "83% agree"],
  "h.usesTitle": ["適合什麼場合", "When to use it"],
  "h.use1Title": ["社群要做決定", "Community decisions"],
  "h.use1Text": [
    "社團、學校、社區、合作社：「接下來一年最該做什麼？」比起投票表決，先看清楚大家的想法分布。",
    "Clubs, schools, neighborhoods, co-ops: \"what should we focus on next year?\" See the landscape of views before any vote.",
  ],
  "h.use2Title": ["開會前先收意見", "Before a meeting"],
  "h.use2Text": [
    "把爭點和共識在會前攤開，會議時間直接花在真正有分歧的地方。",
    "Surface the disagreements and the common ground in advance, so meeting time goes to what actually divides people.",
  ],
  "h.use3Title": ["工作坊現場", "Live workshops"],
  "h.use3Text": [
    "20–50 人掃 QR code 即投，15 分鐘就能一起看意見地圖，接著分組討論。",
    "20–50 people scan a QR code and vote; fifteen minutes later you're reading the opinion map together.",
  ],
  "h.stepsTitle": ["一場討論怎麼進行", "How a round works"],
  "h.step1": [
    "<strong>準備</strong>：訂一個開放式題目，寫 8–15 句「種子意見」，一句一個想法，大家可以同意或不同意。",
    "<strong>Prepare</strong>: pick an open question and write 8–15 \"seed statements\" (one idea each, something people can agree or disagree with).",
  ],
  "h.step2": [
    "<strong>發連結</strong>：打開連結就能投票，不用註冊，想到什麼也可以隨時丟出來。",
    "<strong>Share the link</strong>: participants vote without signing up, and can add their own statements at any time.",
  ],
  "h.step3": [
    "<strong>看地圖</strong>：結果頁即時更新，想法相近的人會靠在一起、自動分成幾群；系統也會找出每群的代表意見，還有<strong>大家都同意的部分</strong>。",
    "<strong>Watch the map</strong>: the report updates live. Similar voters cluster together, and the system surfaces each group's most distinctive statements plus the <strong>statements every group agrees on</strong>.",
  ],
  "h.step4": [
    "<strong>收尾</strong>：和大家一起讀地圖，先看共識、再看分歧；需要的話下載完整資料（匿名化 CSV）。",
    "<strong>Wrap up</strong>: read the map together (consensus first, then the divides), and export the full anonymized CSV if you need it.",
  ],
  "h.stepsMore": [
    "主持技巧、種子意見怎麼寫、要多少人：都在<a1>實務指南</a1>。",
    "Seed-writing tips, group sizes, facilitation flow: see the <a1>facilitator guide</a1>.",
  ],
  "h.demoTitle": ["示範：【模擬】國防軍購特別預算公投", "Demo: a simulated defense-budget referendum"],
  "h.demoText": [
    "113 位<strong>虛構</strong>立法委員（化名取自台灣物種與地景，非真實個人）依政黨席次結構由程式模擬投票。地圖分成 62:51 兩群，在「兩岸對話 vs 軍購嚇阻」上針鋒相對；即使如此，<strong>透明、監督、全民防衛韌性</strong>等五句意見仍然拿到 67–83% 的跨群共識。",
    "113 <strong>fictional</strong> legislators (pseudonyms from Taiwanese wildlife and landscapes — no real names) were simulated according to Taiwan's actual party-seat structure. The map splits 60:53 along the \"dialogue vs. deterrence\" fault line — yet statements about <strong>transparency, oversight, and civil resilience</strong> reach broad cross-group consensus.",
  ],
  "h.demoOpen": [
    "討論開放中：你的每一票都會即時改變地圖。模擬方法見<a1>案例說明</a1>。",
    "The conversation is open: your votes change the map in real time. Method notes in the <a1>case write-up</a1>.",
  ],
  "h.demoJoin": ["加入投票", "Join the voting"],
  "h.demoSee": ["看意見地圖與共識", "See the map & consensus"],
  "h.createIntro": [
    "直接用這個公用示範站就能開始（想要自己的網址與資料，見下方「<a1>自己架一個</a1>」）。",
    "You can use this public demo site directly (for your own site and data, see <a1>Host your own</a1>).",
  ],
  "h.topic": ["題目", "Topic"],
  "h.topicPlaceholder": ["例：我們的社群接下來一年最該做什麼？", "e.g., What should our community focus on next year?"],
  "h.description": ["說明（選填）", "Description (optional)"],
  "h.descriptionPlaceholder": ["給參與者的背景說明", "Background for participants"],
  "h.seeds": ["種子意見（一行一句，建議 8–15 句）", "Seed statements (one per line, 8–15 recommended)"],
  "h.seedsPlaceholder": [
    "例：\n我們應該優先改善新成員的加入體驗。\n線上聚會比實體聚會更適合我們。",
    "e.g.,\nWe should prioritize improving the onboarding experience.\nOnline meetups work better for us than in-person ones.",
  ],
  "h.defaults": [
    "預設：參與者可新增意見並立即公開；匿名資料不開放下載。",
    "Default: participants can add statements and publish them immediately; anonymized data stays private.",
  ],
  "h.settings": ["調整審核與資料設定", "Adjust moderation and data settings"],
  "h.autoApprove": [
    "參與者提出的新意見直接公開（不勾＝需要你先核准）",
    "New statements publish immediately (untick to approve each one yourself)",
  ],
  "h.allowSubmissions": ["開放參與者提出新意見", "Participants can add statements"],
  "h.openData": [
    "公開資料下載（任何人可下載匿名化的投票紀錄，這場討論也會列在<a1>大家的議題</a1>）",
    "Public data export (anyone can download the anonymized votes, and this conversation is listed under <a1>Community topics</a1>)",
  ],
  "h.createButton": ["建立討論", "Create conversation"],
  "h.createFail": ["建立失敗：{msg}", "Couldn't create: {msg}"],
  "h.created": ["討論已建立", "Conversation created"],
  "h.createdParticipate": [
    "<strong>參與連結</strong>（發給所有參與者）：",
    "<strong>Participation link</strong> (share with everyone):",
  ],
  "h.createdReport": [
    "<strong>結果頁</strong>（即時意見地圖，任何人可看）：",
    "<strong>Results page</strong> (live opinion map, public):",
  ],
  "h.createdAdmin": [
    "<strong>管理連結</strong>（只給主持人；<strong>遺失無法找回</strong>，請立刻存到安全的地方）：",
    "<strong>Admin link</strong> (host only; <strong>cannot be recovered if lost</strong> — save it now):",
  ],
  "h.createdKeyNote": [
    "管理金鑰放在網址「#」之後，不會被送到伺服器、也不會出現在任何紀錄裡。",
    "The host key sits after the \"#\" in the URL and never reaches the server or any logs.",
  ],
  "h.openAdmin": ["前往管理頁", "Open host controls"],
  "h.voteFirst": ["先去投票", "Vote first"],
  "h.selfHostIntro": [
    "想要「自己的網址、自己的資料」時，交給你的 AI 助手，十分鐘內部署到你自己的 Cloudflare 帳號。Cloudflare 是大型網路服務商，<strong>免費方案就夠</strong>跑數百人的討論；資料存在你的帳號裡，隨時可整包下載帶走。",
    "When you want your own URL and your own data, hand it to your AI assistant and it will be running on your own Cloudflare account within minutes. The <strong>free plan is enough</strong> for conversations with hundreds of participants, and your data stays in your account — fully downloadable at any time.",
  ],
  "h.agentTitle": ["交給你的 AI 助手", "Hand it to your AI assistant"],
  "h.agentStep1": [
    "還沒有 Cloudflare 帳號的話，先到 <a1>dash.cloudflare.com/sign-up</a1> 免費註冊（只要 email）。",
    "No Cloudflare account yet? Sign up free at <a1>dash.cloudflare.com/sign-up</a1> (email only).",
  ],
  "h.agentStep2": [
    "把下面這段話貼給 Claude Code、Cursor 等 AI 程式助手。",
    "Paste the prompt below to Claude Code, Cursor, or any coding assistant.",
  ],
  "h.agentStep3": [
    "過程中它會請你在瀏覽器按一次「登入 Cloudflare」，這是唯一需要你動手的一步。",
    "It will ask you to complete one browser login to Cloudflare — the only step you do yourself.",
  ],
  "h.agentPrompt": [
    "請照 https://github.com/audreyt/pocket-polis/blob/main/AGENT.md 的說明，把 Pocket Polis 部署到我的 Cloudflare 帳號（wrangler login 那一步我自己完成），部署完成後用 API 幫我建立第一場討論。",
    "Follow https://github.com/audreyt/pocket-polis/blob/main/AGENT.md to deploy Pocket Polis to my Cloudflare account (I will complete the wrangler login step myself), then create my first conversation via the API.",
  ],
  "h.copyPrompt": ["複製這段話", "Copy this prompt"],
  "h.readAgentMd": ["給 AI 的說明書", "Read AGENT.md"],
  "h.terminal": ["習慣終端機？六行指令也可以", "Prefer a terminal? Six commands"],
  "h.copyCommands": ["複製指令", "Copy commands"],
  "h.faqTitle": ["常見問題", "FAQ"],
  "h.faqServerQ": ["真的不用架伺服器嗎？", "Really no server?"],
  "h.faqServerA": [
    "對。「無伺服器」的意思是：<strong>沒有一台你需要照顧的機器</strong>。不用租主機、不用備份資料庫、不用半夜重開機。程式放在 Cloudflare 的雲端服務上，有人投票才運轉，平常不耗資源也不收費。完整的技術說明（包括我們比較過哪些替代方案）在<a1>這份文件</a1>。",
    "Really. \"Serverless\" means <strong>no machine you have to look after</strong> — no hosting to rent, no database to back up, nothing to reboot at 3am. The code runs on Cloudflare's cloud, works only when someone votes, and costs nothing at rest. The full technical discussion (including the alternatives we weighed) is in <a1>this document</a1> (zh).",
  ],
  "h.faqIdentityQ": ["參與的人會被記名嗎？", "Are participants identified?"],
  "h.faqIdentityA": [
    "不會。不用註冊、不填 email；瀏覽器的 <code>localStorage</code> 會保存一個隨機參與代號、本機投票紀錄與尚未同步的離線投票（用來避免重複計票與計算即時地圖位置，你隨時可在參與頁按「清除本機投票紀錄」刪除）。結果頁和下載的資料裡都沒有任何身分資訊。提醒：這種輕量做法適合彼此有基本信任的社群、課堂、工作坊；高對抗性的公共諮詢請用官方 pol.is。",
    "No. No registration, no email; your browser's <code>localStorage</code> stores a random participant code, your local vote history, and any queued offline votes (to prevent double counting and place you on the live map — you can remove local votes any time via \"Clear local votes\" on the participation page). Neither the report nor the exports contain any identity. Note: this lightweight approach suits communities, classrooms, and workshops with basic trust; for adversarial public consultations, use official pol.is.",
  ],
  "h.faqHowManyQ": ["需要多少人參加才有意義？", "How many participants do I need?"],
  "h.faqHowManyA": [
    "4 人以上（每人投滿門檻票數）才會開始比對。只有分歧勝過運氣，地圖才會分群：40 人左右，鮮明的陣營幾乎都找得到；20 人以下多半只顯示一群。系統設計上支撐到數百至上千人。",
    "Comparing starts at 4 participants (each voting past the threshold). Groups appear only if the votes divide people more than luck would: with about 40 people, clear camps are almost always found; with fewer than 20, you will mostly see one group. The system is designed for hundreds to low thousands.",
  ],
  "h.faqOfficialQ": ["它和官方 pol.is 有什麼不同？", "How is this different from official pol.is?"],
  "h.faqOfficialA": [
    "官方 pol.is 是成熟的大型平台，需要工程團隊自架或申請使用。Pocket Polis 依公開文獻重新實作同一套分群方法（並用官方公開資料驗證過：四場討論中有三場的群數與官方相同，分群一致性 ARI 0.75–0.88），換來「一鍵發起、免費跑」的輕量性。與官方團隊（The Computational Democracy Project）無隸屬關係。",
    "Official pol.is is a mature large-scale platform that needs an engineering team to self-host. Pocket Polis reimplements the same clustering method from the published literature — validated against official open datasets (the number of groups matches in three of four conversations, with an Adjusted Rand Index of 0.75–0.88) — in exchange for one-step, free deployment. Not affiliated with The Computational Democracy Project.",
  ],
  "h.faqDataQ": ["資料存在哪裡？可以帶走嗎？", "Where does the data live? Can I take it with me?"],
  "h.faqDataA": [
    "存在部署者的 Cloudflare 帳號裡，每場討論各自獨立。主持人隨時可以下載完整的意見清單與投票紀錄（匿名化 CSV），也可以選擇開放任何人下載。",
    "In the deployer's own Cloudflare account, each conversation isolated. The host can download the full statement list and anonymized vote records as CSV at any time, or make the export public.",
  ],
  "h.faqTopicsQ": ["「大家的議題」列的是什麼？", "What is listed under Community topics?"],
  "h.faqTopicsA": [
    "<a1>大家的議題</a1>列出這個公用站上、建立時勾選「公開資料下載」的討論。這些題目由使用者自己發起，<strong>不是站方建立的，也未經站方查證或背書</strong>；違反行為準則的討論會被下架。不想被列出就不要勾選那個選項——不勾的討論一樣可以用連結分享，只是不會被列舉。",
    "<a1>Community topics</a1> lists conversations on this public site whose creators ticked \"Public data export\". These topics were started by the people who use the site — <strong>they are not created, vetted, or endorsed by the site operator</strong> — and conversations that break the Code of Conduct are taken down. To stay off the list, leave that option unticked; unlisted conversations still work exactly the same when you share their link.",
  ],
  "h.faqRulesQ": ["示範站有使用規範嗎？", "Does the demo site have rules?"],
  "h.faqRulesA": [
    "有。出現騷擾、仇恨言論、違法內容、洩露個資、灌票操弄等情況時，站方有權下架相關討論、或把它移出<a1>大家的議題</a1>，詳見<a2>行為準則</a2>。自架的站點由部署者自訂規範。",
    "Yes. Conversations involving harassment, hate speech, illegal content, personal-data exposure, or coordinated manipulation may be taken down — or removed from <a1>Community topics</a1> — by the site operator; see the <a2>Code of Conduct</a2>. Self-hosted instances set their own rules.",
  ],
  "h.faqMcpQ": ["Pocket Polis MCP 是什麼？要怎麼用？", "What is Pocket Polis MCP, and how do I use it?"],
  "h.faqMcpA": [
    "MCP 是給 Codex、Claude 等 AI 助手使用的連接方式。一般參與或主持討論不需要設定；想讓 AI 直接建立場次、讀取即時結果或協助綜整時，才需要把 Pocket Polis 的 MCP 端點加進 AI 助手。端點不是網頁，不用在瀏覽器打開。",
    "MCP lets AI assistants such as Codex and Claude connect directly to Pocket Polis. You do not need it to participate in or host an ordinary discussion. Add the MCP endpoint only when you want an AI assistant to create a conversation, read live results, or help synthesize them. The endpoint is not a web page, so do not open it in a browser.",
  ],
  "h.faqMcpUse": [
    "設定一次後，直接告訴 AI 場次網址或 10 碼場次 ID，例如：「讀取這場討論，整理各群立場、跨群共識和主要分歧，並附上意見編號。」讀取指定場次的公開結果不需要金鑰；管理場次或匯出非公開資料時，才需要該場討論的管理金鑰。自架者請把網址換成自己的網域。完整工具與權限說明見 <a1>MCP 文件</a1>。",
    "After this one-time setup, give the assistant a conversation URL or its 10-character ID and ask naturally — for example: “Summarize each group's positions, cross-group consensus, and major disagreements, citing statement IDs.” Reading the public results of a known conversation needs no token. Managing it or exporting private data requires that conversation's admin token. Self-hosters should replace the URL with their own domain. See the complete <a1>MCP tool and access guide</a1>.",
  ],
  "h.footerLinks": [
    "<a1>大家的議題</a1> · <a2>實務指南</a2> · <a3>原始碼</a3>（MIT）· <a4>行為準則</a4> · <a5>English</a5>",
    "<a1>Community topics</a1> · <a2>Facilitator guide</a2> · <a3>Source</a3> (MIT) · <a4>Code of Conduct</a4> · <a5>中文</a5>",
  ],
  "h.footerNote": [
    "Pocket Polis（口袋審議）依 Polis 公開文獻重新實作，與 The Computational Democracy Project 的 pol.is 無隸屬關係。驗證資料：compdemocracy openData（CC BY 4.0）。",
    "Pocket Polis reimplements the clustering method from the published Polis literature; not affiliated with The Computational Democracy Project's pol.is. Validation data: compdemocracy openData (CC BY 4.0).",
  ],
  "h.credit": [
    "Created and maintained by <a1>audreyt</a1> · upstream by <a2>mashbean</a2>",
    "Created and maintained by <a1>audreyt</a1> · upstream by <a2>mashbean</a2>",
  ],

  // 實務指南
  "g.pageTitle": ["實務指南 — Pocket Polis 口袋審議", "Facilitator guide — Pocket Polis"],
  "g.metaDescription": [
    "給審議工作者與主持人的實務指南：什麼時候用意見地圖、種子意見怎麼寫、要多少人、現場怎麼帶、怎麼收尾。",
    "A practical guide for facilitators and hosts: when to use an opinion map, how to write seed statements, how many people you need, how to run the room, how to wrap up.",
  ],
  "g.navStart": ["發起討論", "Start a conversation"],
  "g.tagline": [
    "給審議工作者、社群主持人、老師：怎麼把一場「意見地圖」討論辦好。全程不需要任何技術背景。",
    "For deliberation practitioners, community hosts, and teachers: how to run a good \"opinion map\" conversation. No technical background needed.",
  ],
  "g.fitHeading": ["什麼時候適合用", "When it fits"],
  "g.goodFit": ["適合：", "Good fit:"],
  "g.good1": [
    "議題是開放的，像「我們該往哪走」，而不是「A 或 B 二選一」。",
    "The question is open — \"where should we go\" rather than \"A or B\".",
  ],
  "g.good2": [
    "你想知道<strong>意見的分布</strong>：有幾種立場？各自在意什麼？哪裡其實有共識？",
    "You want the <strong>distribution</strong> of views: how many camps, what each cares about, where the common ground is.",
  ],
  "g.good3": [
    "參與者彼此有基本信任（社群、班級、社區、組織內部、工作坊）。",
    "Participants share basic trust (communities, classes, neighborhoods, internal teams, workshops).",
  ],
  "g.good4": [
    "會前意見蒐集：把爭點先攤開，開會直接談分歧。",
    "Pre-meeting input: lay out the disagreements before the meeting so the meeting goes straight to them.",
  ],
  "g.poorFit": ["不適合：", "Poor fit:"],
  "g.poor1": [
    "需要具名發言或正式表決的場合（這裡一切匿名）。",
    "Settings that need named speech or formal votes (everything here is anonymous).",
  ],
  "g.poor2": [
    "高對抗、有灌票誘因的公共爭議（請用官方 pol.is 或有身分驗證的工具）。",
    "Adversarial public controversies with ballot-stuffing incentives (use official pol.is or identity-verified tools).",
  ],
  "g.poor3": [
    "只有兩三個人的小組（直接談就好；4 人以上才會開始比對）。",
    "Groups of two or three (just talk; comparing starts at 4 participants).",
  ],
  "g.prepHeading": ["準備：題目與種子意見", "Preparing: topic and seed statements"],
  "g.prepTopic": [
    "<strong>題目</strong>訂成一個開放式問題，例如「我們的社區接下來兩年最該投資什麼？」。避免是非題。",
    "Frame the <strong>topic</strong> as an open question, e.g. \"What should our neighborhood invest in over the next two years?\" Avoid yes/no questions.",
  ],
  "g.prepSeeds": [
    "<strong>種子意見</strong>是討論開場時就存在的 8–15 句話，參與者一進來就有東西可投。要領：",
    "<strong>Seed statements</strong> are the 8–15 sentences that exist when the conversation opens, so early participants have something to vote on. Guidelines:",
  ],
  "g.seed1": [
    "<strong>一句一個想法</strong>。「應該增設腳踏車道，也要加強路燈」要拆成兩句。",
    "<strong>One idea per statement</strong> — \"add bike lanes and improve streetlights\" should be two statements.",
  ],
  "g.seed2": [
    "<strong>可以被同意或不同意</strong>：寫成立場句，不要寫問句或事實句。",
    "<strong>Agreeable or disagreeable</strong> — write positions, not questions or facts.",
  ],
  "g.seed3": [
    "<strong>涵蓋不同立場</strong>：刻意放進幾句你自己不同意、但社群裡確實有人這樣想的看法，地圖才照得出全部光譜。",
    "<strong>Cover the spectrum</strong> — deliberately include views you disagree with but that exist in your community; the map should show the whole landscape.",
  ],
  "g.seed4": [
    "<strong>放幾句你猜大家都會同意的</strong>：共識也需要被看見，這些句子之後會出現在共識清單。",
    "<strong>Include a few likely-consensus statements</strong> — consensus needs to be made visible too; these will surface in the common-ground list.",
  ],
  "g.seed5": [
    "口語、具體、280 字內。「改善溝通」太空泛；「重要決定應該提前一週公告」可以投。",
    "Plain, concrete, under 280 characters. \"Improve communication\" is too vague; \"Major decisions should be announced a week in advance\" is votable.",
  ],
  "g.seedExamples": [
    "範例（社區題）：「社區的公共空間應該優先給兒童活動使用」「管理費可以調漲，前提是帳目每月公開」「線上會議的參與品質不輸實體會議」⋯⋯",
    "Examples (neighborhood topic): \"Shared spaces should go first to children's activities.\" \"Management fees can go up, as long as the accounts are published every month.\" \"Joining a meeting online is as good as being in the room.\" …",
  ],
  "g.settingsHeading": ["設定怎麼選", "Choosing the settings"],
  "g.setAutoApprove": [
    "<strong>新意見直接公開</strong>：信任圈內建議開著，討論才有活水；公開連結、或議題敏感時關掉，改由你逐句核准（手機就能按）。",
    "<strong>New statements publish immediately</strong>: keep it on inside a trusted circle — it keeps the conversation alive. Turn it off for public links or sensitive topics and approve each statement yourself (works fine from a phone).",
  ],
  "g.setAllow": [
    "<strong>開放參與者提意見</strong>：這是 Polis 方法的靈魂，盡量開著。只有在純粹「測試既定選項」時才關。",
    "<strong>Participants can add statements</strong>: this is the soul of the Polis method — keep it on unless you are purely testing fixed options.",
  ],
  "g.setOpenData": [
    "<strong>公開資料下載</strong>：學術、公民科技場合建議開，任何人都能驗證你的結論；組織內部討論通常關。",
    "<strong>Public data export</strong>: recommended for academic and civic-tech settings so anyone can verify your conclusions; usually off for internal discussions.",
  ],
  "g.numbersHeading": ["人數與時間", "Numbers and timing"],
  "g.number1": [
    "<strong>4 人起</strong>會開始比對（每人要投滿門檻票數：意見少於 7 句時要全投，7 句以上投 7 句）。",
    "<strong>From 4 participants</strong> comparing begins (each must vote past the threshold: all statements when there are fewer than 7, otherwise 7).",
  ],
  "g.number2": [
    "只有分歧勝過運氣，地圖才會分群：<strong>40 人左右</strong>，鮮明的陣營幾乎都找得到；<strong>20 人以下</strong>多半只顯示一群。<strong>50 人以上</strong>代表性意見與共識清單開始可靠。",
    "Groups appear only if the votes divide people more than luck would: with <strong>about 40</strong> people, clear camps are almost always found; with <strong>fewer than 20</strong>, you will mostly see one group. <strong>Above ~50</strong> the representative and consensus lists become reliable.",
  ],
  "g.number3": [
    "現場工作坊抓 <strong>10–20 分鐘投票</strong>（20–40 句意見）；線上非同步跑 3–7 天，中途提醒一次。",
    "Live workshops: <strong>10–20 minutes of voting</strong> (20–40 statements). Async online: run 3–7 days with one mid-way reminder.",
  ],
  "g.number4": [
    "系統設計上支撐到數百至上千人、數百句意見。",
    "The system is designed for hundreds to low thousands of participants and hundreds of statements.",
  ],
  "g.runHeading": ["現場怎麼帶（工作坊流程）", "Running the room (workshop flow)"],
  "g.run1": [
    "<strong>開場 3 分鐘</strong>：說明匿名（下面有一段可以直接照唸）、示範投一句、強調「略過」是正當選項。",
    "<strong>3-minute opening</strong>: explain anonymity (script below), demo one vote, stress that \"Pass\" is a legitimate choice.",
  ],
  "g.run2": [
    "<strong>投票 10–20 分鐘</strong>：把參與連結變成 QR code 投影（任何 QR 產生器貼上連結即可）。鼓勵大家投完後<strong>丟出自己的意見</strong>，新意見會優先出現在別人的投票序列裡。",
    "<strong>10–20 minutes of voting</strong>: project the participation link as a QR code (any QR generator works). Encourage people to <strong>add their own statements</strong> after voting — new statements get shown to others first.",
  ],
  "g.run3": [
    "<strong>你同時開著管理頁</strong>：核准新意見（若開了審核）、順手把明顯重複的下架。",
    "<strong>Keep the host page open</strong>: approve new statements (if moderation is on) and unpublish obvious duplicates.",
  ],
  "g.run4": [
    "<strong>一起讀地圖 10 分鐘</strong>：投影結果頁。<strong>先讀跨群共識</strong>（「原來這些我們都同意」），再讀各群代表意見（「我們的分歧到底在哪」）。不要急著辯論，先讓大家看見結構。",
    "<strong>Read the map together, 10 minutes</strong>: project the results page. <strong>Common ground first</strong> (\"look what we all agree on\"), then each group's distinctive statements (\"here is where we actually differ\"). Don't rush to debate; let the structure sink in.",
  ],
  "g.run5": [
    "<strong>接到下一步</strong>：把共識句變成行動清單；把最大的分歧句變成下一輪深談的題目。",
    "<strong>Bridge to next steps</strong>: turn consensus statements into an action list; turn the deepest divides into the agenda for the next (deliberative) session.",
  ],
  "g.privacyHeading": ["向參與者說明隱私", "Explaining privacy to participants"],
  "g.privacyScript": [
    "「這個工具是匿名的：不用註冊、不留姓名 email，系統只在你的瀏覽器裡放一個隨機代號，避免同一個人重複計票。你投的每一票只會變成統計；結果頁上的每個點看得出『有一個人在這裡』，但看不出是誰。你提出的意見會公開顯示，但不會標示是誰寫的。」",
    "\"This tool is anonymous: no registration, no name or email. The system keeps one random code in your browser so the same person isn't counted twice. Your votes become statistics only; each dot on the map shows that someone is there, not who they are. Statements you submit are shown publicly but never attributed.\"",
  ],
  "g.howHeading": ["地圖是怎麼算出來的", "How the map is computed"],
  "g.how1": [
    "想像把每個人的全部投票排成一列。投票模式越像的兩個人，就被放得越近；整體攤開成一張二維地圖後，系統自動把「靠在一起的人」圈成群（會自動嘗試 2 到 5 群，選分得最乾淨的那種）。",
    "Imagine laying out each person's full voting record in a row. The more similarly two people voted, the closer they are placed; flattened into a two-dimensional map, people who voted alike sit together, and the system circles the clusters into groups (it tries 2 to 5 groups and keeps the cleanest split).",
  ],
  "g.how2": [
    "人少時，純屬巧合也會讓一些人看起來立場相近。所以分群以前，系統先把每一句的票隨機重發給投過這句的人，重發 99 次。只要有一次和真實的票<strong>一樣分歧</strong>，就不分群，所有人畫在同一群。",
    "In a small poll, luck alone makes some people look alike. So before drawing groups, the system deals the votes on every statement again, at random, among the people who answered it, 99 times. If one of these deals divides people <strong>as much as the real votes do</strong>, no groups are drawn and everybody is shown together.",
  ],
  "g.how3": [
    "每一群的「代表性意見」是：這群人的投法和其他群<strong>差異最大</strong>、而且差異大到不是巧合（有統計檢定把關）的句子。「跨群共識」則是<strong>每一群都傾向同意</strong>的句子；只要有一群不買單，就上不了共識清單。",
    "A group's \"distinctive statements\" are the ones where that group's voting differs <strong>most</strong> from everyone else — with a statistical test guarding against flukes. \"Common ground\" is the statements <strong>every group</strong> leans toward agreeing with; if even one group doesn't, it stays off the list.",
  ],
  "g.how4": [
    "而在分歧一側，除了依群間落差排序外，本系統亦內建<strong>多元張力光譜</strong>：先把同一陳述的「同意」與「不同意」視為獨立立場，再於滿足比例代表配額的同時以 ε-鄰居排重，確保端出的 4–5 則代表立場彼此不重複、盡可能涵蓋不同立場群體，與「跨群共識／橋接排序」互補（方法源自 DiverseBJR，Hafid, Berriche & Cointet 2026, arXiv:2602.15439）。",
    "On the tension side, Pocket Polis complements common ground and bridging rank with a <strong>Diverse tension spectrum</strong>: each contested statement's agree and disagree sides are treated as separate candidate stances, then selected with proportional representation budgets and ε-neighborhood deduplication so the surfaced 4–5 stances cover distinct viewpoints without redundancy (credit: DiverseBJR — Hafid, Berriche & Cointet 2026, arXiv:2602.15439).",
  ],
  "g.how5": [
    "這套方法重新實作自 Polis 的公開文獻，並用官方公開的真實對話資料驗證過（分群結果與官方高度一致）。想看數學細節：<a1>演算法說明</a1>、<a2>驗證報告</a2>。",
    "The method is reimplemented from the published Polis literature and validated against official open conversation data (our clustering closely matches the official runs). For the math: <a1>algorithm notes</a1>, <a2>validation report</a2>.",
  ],
  "g.wrapHeading": ["收尾與後續", "Wrapping up"],
  "g.wrap1": [
    "討論結束時到管理頁<strong>關閉投票</strong>（結果頁保持可看），下載兩個 CSV 留檔。",
    "Close voting from the host page when done (the results stay viewable) and download both CSVs for the record.",
  ],
  "g.wrap2": [
    "寫總結時的順序：參與規模 → 共識清單 → 群的樣貌與代表意見 → 下一步。共識放最前面，那是這個方法最有價值的產出。",
    "Summary order: participation numbers → consensus list → the groups and their distinctive views → next steps. Lead with consensus — it is this method's most valuable output.",
  ],
  "g.wrap3": [
    "把共識句直接變成提案或行動項；把分歧最深的句子帶進下一場（審議式）討論。",
    "Turn consensus statements into proposals or action items; carry the deepest divides into the next deliberative session.",
  ],
  "g.limitsHeading": ["使用上的限制", "Honest limitations"],
  "g.limit1": [
    "匿名代號存在瀏覽器裡：換裝置＝新身分。擋得住誤按、擋不住刻意灌票。",
    "The anonymous code lives in the browser: a new device means a new identity. It prevents accidents, not determined ballot-stuffing.",
  ],
  "g.limit2": [
    "意見地圖呈現的是「投票行為的結構」，不是民調的代表性樣本；來參加的人不等於整個社會。",
    "The map shows the structure of voting behavior — it is not a representative poll; participants are not the population.",
  ],
  "g.limit3": [
    "分群是演算法的整理，不是標籤。讀地圖時談「這一群的投法」，不要談「這一群是什麼人」。",
    "Groups are an algorithmic summary, not labels. Read the map as \"how this group voted\", never \"who these people are\".",
  ],
  "g.startButton": ["發起一場討論", "Start a conversation"],
  "g.seeDemo": ["看示範結果", "See the demo results"],
  "g.footerLinks": [
    "<a1>回首頁</a1> · <a2>原始碼</a2> · <a3>English</a3>",
    "<a1>Home</a1> · <a2>Source</a2> · <a3>中文</a3>",
  ],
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

// 含連結的段落：譯文以 <strong>、<code> 與 <a1>、<a2>⋯ 標記，後者依序對應頁面裡既有的連結，
// 網址因此只寫在 HTML；全程以 DOM 節點組字，不解析 HTML。
const RICH_TAG = /<(strong|code|a([1-9]))>([^<]*)<\/\1>/g;
const richAnchors = new WeakMap();

function renderRich(el, text) {
  if (!richAnchors.has(el)) richAnchors.set(el, [...el.querySelectorAll("a")]);
  const anchors = richAnchors.get(el);
  const nodes = [];
  let last = 0;
  for (const match of text.matchAll(RICH_TAG)) {
    const [whole, tag, anchorIndex, inner] = match;
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const node = anchorIndex ? anchors[Number(anchorIndex) - 1] : document.createElement(tag);
    if (node) {
      node.textContent = inner;
      nodes.push(node);
    } else {
      nodes.push(inner);
    }
    last = match.index + whole.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  el.replaceChildren(...nodes);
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
  for (const el of root.querySelectorAll("[data-i18n-rich]")) {
    renderRich(el, t(el.dataset.i18nRich));
  }
  for (const el of root.querySelectorAll("[data-i18n-content]")) {
    el.setAttribute("content", t(el.dataset.i18nContent));
  }
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) {
    el.setAttribute("placeholder", t(el.dataset.i18nPlaceholder));
  }
  for (const el of root.querySelectorAll("[data-i18n-aria-label]")) {
    el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
  }
  const home = typeof document !== "undefined" ? document.getElementById("home-link") : null;
  if (home) home.href = homeHref(lang);
}

/** 各語言的首頁網址：中文首頁在 /，英文在 /en，其餘用同一頁加 ?lang=。 */
export function homeHref(code) {
  if (code === "zh-TW") return "/";
  if (code === "en") return "/en";
  return `/?lang=${code}`;
}

/** 各語言的實務指南網址，規則與 homeHref 相同。 */
export function guideHref(code) {
  if (code === "zh-TW") return "/guide";
  if (code === "en") return "/en/guide";
  return `/guide?lang=${code}`;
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
    // /en 與 /en/guide 固定為英文；換成其他語言時回到共用的頁面
    if (url.pathname === "/en") url.pathname = "/";
    if (url.pathname === "/en/guide") url.pathname = "/guide";
    url.searchParams.set("lang", next);
    location.href = url.toString();
  });
  node.append(select);
}

export { lang };
