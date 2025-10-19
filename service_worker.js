chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) {
    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: false },
      world: 'MAIN',
      func: handleClearForwardHistory,
    });
  } catch (error) {
    console.error('Script injection failed:', error);
  }
});

function handleClearForwardHistory() {
  try {
    history.pushState(null, document.title, window.location.href);
  } catch (error) {
    console.error('Failed to clear forward history:', error);
  }
}
