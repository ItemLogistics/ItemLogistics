// The camera beside the SKU in the window "Add item": a live picture over HTTPS, over HTTP a photo, as the browser gives a page
// without a certificate no camera. A code that was read is put into the field as if it were typed. Why nothing was read is a
// message in the corner, as the place under the camera is closed again. All arguments are ids.
function initSkuScanner(skuInputId: string, scanBtnId: string, cancelBtnId: string, areaId: string, _viewportId: string, videoId: string, captureId: string, hintId: string): void {
    const field = document.getElementById(skuInputId) as HTMLInputElement, video = document.getElementById(videoId) as HTMLVideoElement;
    const button = document.getElementById(scanBtnId) as HTMLButtonElement, photo = document.getElementById(captureId) as HTMLInputElement;
    const area = document.getElementById(areaId)!, hint = document.getElementById(hintId)!;
    const whatToDo = hint.textContent;
    let camera: BarcodeReading | null = null;

    const show = (isOpen: boolean): void => { area.classList.toggle('d-none', !isOpen); };
    const drawButton = (icon: string): void => { button.innerHTML = `<i class="bi bi-${icon}"></i>`; };
    const enter = (code: string): void => {
        field.value = code;
        field.dispatchEvent(new Event('input'));
        field.focus();
    };
    const switchOff = (): void => {
        camera?.stop();
        camera = null;
        drawButton('camera');
        show(false);
    };
    const switchOn = (): void => {
        show(true);
        drawButton('stop-circle');
        camera = BarcodeScanner.scanFromVideo(video, {
            onResult(code) {
                switchOff();
                enter(code);
            },
            onError(error) {
                switchOff();
                showToast(t('Camera unavailable: {0}', (error as Error).message || error), 'danger');
            },
        });
    };
    const readPhoto = async (file: File): Promise<void> => {
        show(true);
        hint.textContent = t('Reading barcode…');
        button.disabled = true;
        try {
            enter(await BarcodeScanner.scanFromImageFile(file));
        } catch {
            showToast(t('Could not read barcode — try again in better light.'), 'danger');
        }
        show(false);
        hint.textContent = whatToDo;
        button.disabled = false;
    };

    document.getElementById(cancelBtnId)!.addEventListener('click', switchOff);
    button.addEventListener('click', () => {
        if (camera) switchOff();
        else if (window.isSecureContext) switchOn();
        else photo.click();
    });
    photo.addEventListener('change', () => {
        const file = photo.files?.[0];
        photo.value = '';    // so that the same photo is a change again
        if (file) void readPhoto(file);
    });
}
