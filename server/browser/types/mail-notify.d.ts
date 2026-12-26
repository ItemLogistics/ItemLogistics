/** What a POST of the notifications is answered: saved, how many addresses get the summary, or why not. */
interface MailNotifyAnswer {
    sent?: number;
    error?: string;
}
