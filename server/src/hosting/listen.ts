// The ports of the server (#65 step 12): PR 12b-1 opens the plain HTTP port, 12d adds port 80 and the HTTPS port.
import type { SecureContextOptions } from 'node:tls';
import type { Front } from '../front/pipeline.ts';

export interface ListenConfig {
    /** The plain HTTP port, on every address */
    readonly httpPort: number;
}

export interface Listeners {
    /** Takes no new connections; resolves when the open ones have ended. */
    close(): Promise<void>;
    closeIdleConnections(): void;
    closeAllConnections(): void;
}

/** Opens every port, or none: it rejects with the port in the message. Nothing is opened yet. */
export async function openListeners(_front: Front, _config: ListenConfig): Promise<Listeners> {
    return { close: async () => {}, closeIdleConnections: () => {}, closeAllConnections: () => {} };
}

/** Serves another certificate from the next connection on, without a restart. Without an HTTPS port it does nothing. */
export function swapCertificate(_context: SecureContextOptions): void {}
