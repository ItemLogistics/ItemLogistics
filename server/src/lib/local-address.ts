// The address of this computer in its network, for the links that name it (#65 step 11; NetworkUtility.cs before): the tab
// "App Info" of the Settings page. Whether an address is this computer's is another question, own-address.ts.
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

/**
 * The address the computer would use to reach the internet, as it names itself to the devices around it: connecting a UDP
 * socket makes the system choose its route and sends nothing. Without a route, as in a network of its own without a gateway, it is the
 * first address of a network card, and without one of these "localhost".
 */
export function localAddress(host = '8.8.8.8', port = 80, cards = networkInterfaces): Promise<string> {
    return new Promise((resolve) => {
        const socket = createSocket('udp4');
        const done = (address: string): void => {
            resolve(address);
            socket.close();
        };
        socket.once('error', () => done(cardAddress(cards()) ?? 'localhost'));
        socket.once('connect', () => done(socket.address().address));
        socket.connect(port, host);
    });
}

/** Networks of containers and virtual machines on this computer, which no other device reaches. */
const INSIDE = /^(docker|br-|veth|virbr|lxc|cni|podman)/;
const cardAddress = (cards: ReturnType<typeof networkInterfaces>): string | undefined => Object.entries(cards).filter(([name]) => !INSIDE.test(name))
    .flatMap(([, addresses]) => addresses ?? []).find(({ family, internal, address }) => family === 'IPv4' && !internal && !address.startsWith('169.254.'))?.address;

/** The address of the app on one of this computer's names or addresses: always this computer, never one from data. */
export const serverUrl = (host: string, port: number): string => `http://${host}:${port}`;
