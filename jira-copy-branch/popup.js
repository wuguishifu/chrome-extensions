function toBranch(key, title) {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, " ")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return `${key.toLowerCase()}-${slug}`;
}

async function readTicket() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const KEY_RE = /([A-Z][A-Z0-9_]+-\d+)/;

      let key = null;
      const fromPath = location.pathname.match(/\/browse\/([A-Z][A-Z0-9_]+-\d+)/i);
      const fromQuery = location.search.match(/[?&]selectedIssue=([A-Z][A-Z0-9_]+-\d+)/i);
      if (fromPath) key = fromPath[1];
      else if (fromQuery) key = fromQuery[1];

      let title = null;
      const summaryEl =
        document.querySelector('[data-testid="issue.views.issue-base.foundation.summary.heading"]') ||
        document.querySelector('[data-test-id="issue.views.issue-base.foundation.summary.heading"]') ||
        document.querySelector('h1[data-component-selector*="summary" i]');
      if (summaryEl && summaryEl.textContent) title = summaryEl.textContent.trim();

      if (!title || !key) {
        const t = document.title || "";
        const tm = t.match(/^\[([A-Z][A-Z0-9_]+-\d+)\]\s*(.+?)\s*-\s*[^-]+\s*-\s*Jira/i);
        if (tm) {
          if (!key) key = tm[1];
          if (!title) title = tm[2];
        } else {
          const km = t.match(KEY_RE);
          if (!key && km) key = km[1];
        }
      }

      return { key, title };
    },
  });

  return result || {};
}

async function copy(text) {
  await navigator.clipboard.writeText(text);
}

async function main() {
  const branchEl = document.getElementById("branch");
  const statusEl = document.getElementById("status");
  const copyBtn = document.getElementById("copy");

  let branch = "";
  try {
    const { key, title } = await readTicket();
    if (!key || !title) {
      branchEl.textContent = "Could not detect a Jira ticket on this page.";
      branchEl.classList.add("error");
      copyBtn.disabled = true;
      return;
    }
    branch = toBranch(key, title);
    branchEl.textContent = branch;

    try {
      await copy(branch);
      statusEl.textContent = "Copied!";
    } catch {
      // user can click the button to retry
    }
  } catch (e) {
    branchEl.textContent = "Error: " + e.message;
    branchEl.classList.add("error");
    copyBtn.disabled = true;
    return;
  }

  copyBtn.addEventListener("click", async () => {
    try {
      await copy(branch);
      statusEl.textContent = "Copied!";
      statusEl.classList.remove("error");
    } catch {
      statusEl.textContent = "Copy failed";
      statusEl.classList.add("error");
    }
  });
}

main();
