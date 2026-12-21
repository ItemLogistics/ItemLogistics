// "Install as app" from the user menu (the .NET app's _InstallApp.cshtml until #65 step 8d). pwa.js shows the one part
// that fits the browser, and on a computer the code for the phone.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';

export function installApp(ctx: PageContext): Html {
    const { t, THtml } = ctx.texts;
    return html`
<div class="modal fade" id="installAppModal" tabindex="-1" aria-labelledby="install-app-title" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered">
    <div class="modal-content">
      <div class="modal-header">
        <h5 class="modal-title" id="install-app-title"><i class="bi bi-phone me-2"></i>${t('Install as app')}</h5>
        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
      </div>
      <div class="modal-body">
        <p>${t('Inventory Store then opens like an app, with its own icon and without the address bar.')}</p>
        <div data-install="prompt" hidden>
          <button type="button" class="btn btn-primary" id="install-app-now"><i class="bi bi-download me-1"></i>${t('Install')}</button>
        </div>
        <div data-install="ios" hidden>
          <ol class="install-steps">
            <li><span class="install-step-icon" aria-hidden="true"><i class="bi bi-box-arrow-up"></i></span>
                <span>${THtml('Tap <strong>Share</strong> in Safari. On newer iPhones it is in the <strong>⋯</strong> menu.')}</span></li>
            <li><span class="install-step-icon" aria-hidden="true"><i class="bi bi-plus-square"></i></span>
                <span>${THtml('Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.')}</span></li>
          </ol>
        </div>
        <div data-install="http" hidden>
          <div class="alert alert-warning mb-0">
            ${t('Phones and tablets install the app only from a secure address that starts with https://. This one starts with http://.')}
            <a href="/UserGuide#phone-app" class="alert-link">${t('How to set it up')}</a>
          </div>
        </div>
        <div data-install="other" hidden>
          <p class="mb-0">${THtml('Open the menu of the browser and choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>.')}</p>
        </div>
        <div id="install-app-code" class="install-code" hidden>
          <hr>
          <p class="small text-muted mb-2">${t('For a phone or tablet: scan this code with its camera, then install it there.')}</p>
          <canvas id="install-app-qr" width="180" height="180" role="img" aria-label="${t('QR code of this address')}"></canvas>
          <div id="install-app-address" class="small text-muted text-break mt-1"></div>
        </div>
      </div>
    </div>
  </div>
</div>`;
}
