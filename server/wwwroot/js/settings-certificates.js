// Settings > Certificates: the QR code that leads a device to the certificate it needs. The address stands below it as text.
(function () {
    var code = document.getElementById('ca-code');
    if (code && window.QRCode) QRCode.toCanvas(code, code.getAttribute('data-address'), { width: 180, margin: 1 });
})();
