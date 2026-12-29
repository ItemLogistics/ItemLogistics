/** What is agreed with a client (#461), in the words of the pages. */
declare var serviceWords: {
    /** Where an entry stands, as markup */
    state(state: ServiceState): string;
    /** A day (yyyy-MM-dd) in the language of the page */
    day(day: string): string;
};

type ServiceState = 'planned' | 'active' | 'soon' | 'ended';
/** GET /api/clients/{id}/services; days are yyyy-MM-dd, endsOn null: until further notice. */
interface ServiceBrief {
    readonly id: number;
    readonly name: string;
    readonly number: string | null;
    readonly startsOn: string | null;
    readonly endsOn: string | null;
    readonly state: ServiceState;
}
/** GET /api/services/{id} */
interface ServiceFull extends ServiceBrief {
    readonly client: { readonly id: number; readonly name: string };
    readonly notes: string | null;
}
