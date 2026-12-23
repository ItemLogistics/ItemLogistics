import { N, type Module } from '../manifest.ts';

export const labels = {
    key: 'labels', name: N('Labels'), icon: 'bi-upc', enabledByDefault: true,
    description: N('Print barcodes and QR codes for items and locations, as a list, as labels on A4 or on a label printer. The Barcode Sheet is a tab of the reports, so it is only there while the Reports module is on.'),
} as const satisfies Module;
