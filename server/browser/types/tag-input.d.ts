/** The colour of a tag, from its name alone */
declare function tagColor(name: string): string;
/** A tag as HTML */
declare function tagPillHtml(name: string): string;
/** The condition of a piece as HTML, in the colour chosen for it, else in that of its name */
declare function conditionPillHtml(condition: Pick<PieceCondition, 'name' | 'color'>): string;
/** The field for tags in an element; null: the element is not there. */
declare function initTagInput(rootId: string, allTagNames: (string | ItemTag)[], selectedNames: (string | ItemTag)[]): TagInput | null;

interface TagInput {
    /** The names in the field, as they were written */
    getTags(): string[];
}
