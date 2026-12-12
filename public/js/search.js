document.addEventListener('DOMContentLoaded', () => {
  const mainSearchInput = document.querySelector('.main-search-input');
  const addressBarInput = document.querySelector('.address-bar-input');

  function processSearch(searchTerm) {
    if (!searchTerm) return;

    const searchUrl = window.glintSearchEngines?.resolveUrl(
      searchTerm,
      window.glintSettings?.searchEngine
    );
    if (!searchUrl) return;
    if (!/^https?:\/\//i.test(searchTerm) && !/^glint:\/\//i.test(searchTerm)) window.glintSuggestions?.recordSearch(searchTerm);

    window.dispatchEvent(new CustomEvent('glint:search', {
      detail: { searchTerm: searchTerm, searchUrl: searchUrl }
    }));
  }

  mainSearchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const searchTerm = mainSearchInput.value.trim();
      if (addressBarInput) {
        addressBarInput.value = searchTerm;
      }
      processSearch(searchTerm);
    }
  });

  addressBarInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const searchTerm = addressBarInput.value.trim();
      processSearch(searchTerm);
    }
  });

  mainSearchInput.addEventListener('focus', () => {
    mainSearchInput.classList.add('focused');
  });

  mainSearchInput.addEventListener('blur', () => {
    mainSearchInput.classList.remove('focused');
  });

  window.addEventListener('glint:settings-updated', () => {
    // settings updated
  });
});