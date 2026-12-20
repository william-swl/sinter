/** R-ING-14: a readable anchor such as `[^raw/Q4 Report.pdf#p12_chunk3]`. The file name may hold spaces or a `#` (the chunk id after the last `#` never does); an anchor never spans lines. */
export const CITATION_ANCHOR = /\[\^([^\]\n]+)#([^\]\s#]+)\]/g
