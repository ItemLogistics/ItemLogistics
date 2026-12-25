// Whether an address is one of this computer itself. own-address.ts has its own for the bytes of an address.
import { isIPv4 } from 'node:net';
import { ipv6Bytes } from '../signin/address.ts';

/** IPAddress.IsLoopback: 127.0.0.0/8, ::1 and ::ffff:127.0.0.1; an address with a zone is none. */
export function isLoopback(address: string): boolean {
    if (isIPv4(address)) return address.startsWith('127.');
    const bytes = address.includes('%') ? null : ipv6Bytes(address);
    if (bytes === null) return false;
    const hex = Buffer.from(bytes).toString('hex');
    return hex === '1'.padStart(32, '0') || hex === 'ffff7f000001'.padStart(32, '0');
}
