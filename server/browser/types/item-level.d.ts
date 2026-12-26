/** The parts of the stock bar; null: there is nothing to draw. */
declare function levelParts(stock: StockNumbers): { all: number; least: number; parts: [string, number][] } | null;
/** The stock bar as HTML; '' for none */
declare function levelHtml(stock: StockNumbers): string;
