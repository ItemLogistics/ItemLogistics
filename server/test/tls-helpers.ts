// Throwaway CAs and server certificates for the tests of server/src/tls. Every key is made here, in memory.
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { ipAddress } from '../src/tls/names.ts';
import { caCertificate, issuerOf, newSerial, serverTbs, signCertificate, type ServerPlan } from '../src/tls/x509.ts';

export const newKey = (): { privateKey: KeyObject; publicKey: KeyObject } => generateKeyPairSync('ec', { namedCurve: 'P-256' });

export interface TestCa {
    readonly key: KeyObject;
    readonly cert: Buffer;
}

export function makeCa({ now = new Date(), domains = ['example.lan', 'inventar'], critical = true, site = 'Lab 1' } = {}): TestCa {
    const { privateKey } = newKey();
    return { key: privateKey, cert: caCertificate({ key: privateKey, site, now, domains, critical, serial: newSerial() }) };
}

export interface TestLeaf extends ServerPlan {
    readonly cert: Buffer;
    readonly key: KeyObject;
}

export function issue(ca: TestCa, { dns = ['inventar', 'inventar.example.lan'], ips = ['192.168.1.10', 'fd00::10'], days = 397, now = new Date() } = {}): TestLeaf {
    const { privateKey, publicKey } = newKey();
    const plan = serverTbs({ issuer: issuerOf(ca.cert), publicKey, dns, ips: ips.map(ipAddress), days, now, serial: newSerial() });
    return { ...plan, cert: signCertificate(plan.tbs, ca.key), key: privateKey };
}
