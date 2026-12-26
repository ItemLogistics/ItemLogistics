/** How a request for a certificate ended, in words for sayUpdate */
declare function certificateResult(last: UpdaterAnswer): UpdateSaid;

/** What the names and addresses of a certificate are chosen from, and what is asked for */
interface CertificateNames {
    dns: string[];
    ips: string[];
}
