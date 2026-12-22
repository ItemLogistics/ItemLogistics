// The address of this computer in its network, for the links that name it (#65 step 11; NetworkUtility.cs before): the tab
// "App Info" of the Settings page. Whether an address is this computer's is another question, own-address.ts.
import { createSocket } from 'node:dgram';

/**
 * The address the computer would use to reach the internet, as it names itself to the devices around it: connecting a UDP
 * socket makes the system choose its route and sends nothing. Without a route (no network) it is "localhost", at once.
 */
export function localAddress(host = '8.8.8.8', port = 80): Promise<string> {
    return new Promise((resolve) => {
        const socket = createSocket('udp4');
        const done = (address: string): void => {
            resolve(address);
            socket.close();
        };
        socket.once('error', () => done('localhost'));
        socket.once('connect', () => done(socket.address().address));
        socket.connect(port, host);
    });
}

/** The address of the app on one of this computer's names or addresses: always this computer, never one from data. */
export const serverUrl = (host: string, port: number): string => `http://${host}:${port}`;
