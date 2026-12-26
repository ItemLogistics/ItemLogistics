/** An update as the page shows it: the signature file this page sent, or what the server has. by, at: who sent it, and when */
interface UpdateOffered extends Pick<UpdaterRequest, 'id' | 'from' | 'to' | 'size' | 'notes'> {
    by?: string | null;
    at?: string;
}
