(() => {
  const BUTTON_ID = "jira-copy-branch-btn";
  const DEFAULT_LABEL = "Copy branch name";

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

  function getKey() {
    const fromPath = location.pathname.match(
      /\/browse\/([A-Z][A-Z0-9_]+-\d+)/i,
    );
    if (fromPath) return fromPath[1];
    const fromQuery = location.search.match(
      /[?&]selectedIssue=([A-Z][A-Z0-9_]+-\d+)/i,
    );
    if (fromQuery) return fromQuery[1];
    const t = document.title || "";
    const tm = t.match(/\[([A-Z][A-Z0-9_]+-\d+)\]/);
    return tm ? tm[1] : null;
  }

  function getSummaryEl() {
    return (
      document.querySelector(
        'form:has([data-testid="issue.views.issue-base.foundation.summary.heading"])',
      ) ||
      document.querySelector(
        'form:has([data-test-id="issue.views.issue-base.foundation.summary.heading"])',
      ) ||
      document.querySelector(
        'form:has(h1[data-component-selector*="summary" i])',
      )
    );
  }

  function flash(btn, text, ms = 1500) {
    btn.textContent = text;
    clearTimeout(btn._resetTimer);
    btn._resetTimer = setTimeout(() => {
      btn.textContent = DEFAULT_LABEL;
    }, ms);
  }

  function makeButton() {
    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.textContent = DEFAULT_LABEL;
    btn.style.cssText = [
      "margin-top: 8px",
      "padding: 4px 10px",
      'font: 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      "background: #f4f5f7",
      "color: #42526e",
      "border: 1px solid #dfe1e6",
      "border-radius: 3px",
      "cursor: pointer",
      "display: inline-block",
    ].join(";");

    btn.addEventListener(
      "mouseenter",
      () => (btn.style.background = "#ebecf0"),
    );
    btn.addEventListener(
      "mouseleave",
      () => (btn.style.background = "#f4f5f7"),
    );

    btn.addEventListener("click", async () => {
      const key = getKey();
      const summary = getSummaryEl();
      const title = summary ? summary.textContent.trim() : "";
      if (!key || !title) {
        flash(btn, "Could not detect ticket");
        return;
      }
      const branch = toBranch(key, title);
      try {
        await navigator.clipboard.writeText(branch);
        flash(btn, `Copied: ${branch}`, 2000);
      } catch {
        flash(btn, "Copy failed");
      }
    });

    return btn;
  }

  function inject() {
    if (document.getElementById(BUTTON_ID)) return;
    const summary = getSummaryEl();
    if (!summary) return;
    summary.insertAdjacentElement("afterend", makeButton());
  }

  function reset() {
    const existing = document.getElementById(BUTTON_ID);
    if (existing) existing.remove();
    inject();
  }

  const observer = new MutationObserver(() => {
    if (!document.getElementById(BUTTON_ID)) inject();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      setTimeout(reset, 300);
    }
  }, 500);

  inject();
})();
