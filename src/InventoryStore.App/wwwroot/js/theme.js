// The theme the visitor chose (site.js toggleTheme), set before the page is drawn. Loaded in the head of the layout,
// before the style sheets, so that a dark page never shows light first.
(function(){var t=localStorage.getItem('it-theme');if(t)document.documentElement.setAttribute('data-bs-theme',t);}())
