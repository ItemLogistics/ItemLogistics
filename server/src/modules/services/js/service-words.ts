// What is agreed with a client (#461), in the words of the page Services (services.js) and of the window of a client (client-services.js).
(function () {
    const SIGNS: Readonly<Record<ServiceState, readonly [tone: string, icon: string]>> = {
        planned: ['info', 'bi-calendar-event'], active: ['ok', 'bi-check-circle'], soon: ['warn', 'bi-hourglass-split'], ended: ['', 'bi-x-circle']
    };
    window.serviceWords = {
        state(state) {
            const [tone, icon] = SIGNS[state], word = state === 'planned' ? t('Not started yet') : state === 'soon' ? t('Ends soon') : state === 'ended' ? t('Ended') : t('Active');
            return `<span class="il-st${tone && ` il-st-${tone}`}"><i class="bi ${icon}" aria-hidden="true"></i>${escHtml(word)}</span>`;
        },
        day: (day) => new Date(`${day}T00:00:00`).toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' })
    };
}());
