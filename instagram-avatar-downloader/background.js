// Background service worker: downloads the HD avatar URL the content
// script resolved.

function sanitizeFilenamePart(value) {
  const cleaned = String(value ?? "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "instagram";
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "DOWNLOAD_AVATAR") return false;

  const { username, url } = message.payload ?? {};
  if (!url) {
    sendResponse({ error: "no avatar url" });
    return false;
  }

  chrome.downloads.download(
    {
      url,
      filename: `${sanitizeFilenamePart(username)}_avatar.jpg`,
      conflictAction: "uniquify",
    },
    (downloadId) => {
      if (chrome.runtime.lastError) {
        sendResponse({ error: chrome.runtime.lastError.message });
      } else {
        sendResponse({ success: true, downloadId });
      }
    }
  );
  return true; // keep the message channel open for the async response
});