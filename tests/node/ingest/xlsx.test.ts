// @vitest-environment node
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { rawKind } from '../../../src/main/ingest/detect'
import { xlsxToIndex } from '../../../src/main/ingest/xlsx'
import { sha256 } from '../../../src/main/fs/internal-writes'
import { makeXlsx, type XlsxCell } from '../../fixtures/make-xlsx'

const table = (rows: number, cols = ['A', 'B', 'C']) => {
  const cells: Record<string, XlsxCell> = {}
  for (let r = 1; r <= rows; r++) {
    cells[`${cols[0]}${r}`] = { v: r === 1 ? 'Variant' : `V${r}` }
    cells[`${cols[1]}${r}`] = r === 1 ? { v: 'KD' } : { v: r / 100, s: 1 }
    cells[`${cols[2]}${r}`] = { v: r === 1 ? 'Note' : `n${r}` }
  }
  return cells
}

describe('XLSX parsing', () => {
  it('[R-ING-01] classifies .xlsx as its own kind', () => {
    expect(rawKind('a.XLSX')).toBe('xlsx')
    expect(rawKind('a.xls')).toBe('other')
  })

  it('[R-ING-17] keeps empty, zero, error, formula and missing cached results apart', async () => {
    const book = await makeXlsx([
      {
        name: 'Sheet1',
        cells: {
          A1: { v: 'Variant' }, B1: { v: 'Value' },
          A2: { v: 'pct' }, B2: { v: 0.125, s: 1 },
          A3: { v: 'zero' }, B3: { v: 0 },
          A4: { v: 'empty' },
          A5: { v: 'calc' }, B5: { f: 'B2/100', v: 0.00125 },
          A6: { v: 'err' }, B6: { f: 'B2/B3', e: '#DIV/0!' },
          A7: { v: 'nocache' }, B7: { f: 'B2*2' },
          A8: { v: 'day' }, B8: { v: 45000, s: 2 },
          A9: { v: 'pipe|cell' }, B9: { v: true }
        }
      }
    ])
    const out = await xlsxToIndex(book)
    expect(out.text).toContain('| 2 | pct | 12.5% (raw 0.125) |')
    expect(out.text).toContain('| 3 | zero | 0 |')
    expect(out.text).toMatch(/\| 4 \| empty \| {2}\|/)
    expect(out.text).toContain('0.00125 {=B2/100}')
    expect(out.text).toContain('#DIV/0! (error) {=B2/B3}')
    expect(out.text).toContain('{=B2*2} (no cached result)')
    expect(out.text).toContain('2023-03-15 (raw 45000)')
    expect(out.text).toContain('pipe\\|cell | TRUE')
  })

  it('[R-ING-17] honours the 1904 date system and writes merged ranges once', async () => {
    const book = await makeXlsx([{ name: 'S', cells: { A1: { v: 'Title' }, A2: { v: 45000, s: 2 } }, merges: ['A1:C1'] }], { date1904: true })
    const out = await xlsxToIndex(book)
    expect(out.text).toContain('2027-03-16')
    expect(out.text).toContain('Merged ranges: A1:C1')
    expect(out.text).toMatch(/\| 1 \| Title \| {2}\| {2}\|/)
  })

  it('[R-ING-18] a table of 50 rows is one chunk, 51 rows split into row ranges of at most 20', async () => {
    const small = await xlsxToIndex(await makeXlsx([{ name: 'Sheet1', cells: table(50) }]))
    expect(small.chunks.map((c) => c.id)).toEqual(['sheet1_A1-C50'])
    const big = await xlsxToIndex(await makeXlsx([{ name: 'Sheet1', cells: table(51) }]))
    expect(big.chunks.map((c) => c.id)).toEqual(['sheet1_A1-C20', 'sheet1_A21-C40', 'sheet1_A41-C51'])
    const tail = big.chunks.at(-1)!
    expect(big.text.slice(tail.start, tail.end)).toContain('| 51 | V51 | 51.0% (raw 0.51) | n51 |')
    expect(tail).toMatchObject({ kind: 'table', page: null, fingerprint: sha256(big.text.slice(tail.start, tail.end)).slice(0, 16) })
  })

  it('[R-ING-18] sheets become sections with unique, readable anchors', async () => {
    const out = await xlsxToIndex(
      await makeXlsx([
        { name: 'Sheet 1', cells: table(3) },
        { name: 'sheet-1', cells: table(3) },
        { name: '结合 数据', cells: table(2) },
        { name: 'Blank', cells: {} }
      ])
    )
    expect(out.sections.map((s) => s.title)).toEqual(['Sheet 1', 'sheet-1', '结合 数据'])
    expect(out.chunks.map((c) => c.id)).toEqual(['sheet-1_A1-C3', 'sheet-1-2_A1-C3', '结合-数据_A1-C2'])
    expect(out.chunks.every((c, i) => out.sections.some((s) => s.id === c.section_id) && i >= 0)).toBe(true)
    expect(new Set(out.chunks.map((c) => c.id)).size).toBe(3)
  })

  it('[R-ING-18] a workbook without any cell value is rejected', async () => {
    await expect(xlsxToIndex(await makeXlsx([{ name: 'Blank', cells: {} }]))).rejects.toThrow(/no cell values/)
  })

  it('[R-ING-16] rejects non-packages, missing workbook, unsafe paths, oversize and too many cells', async () => {
    await expect(xlsxToIndex(Buffer.from('nope'))).rejects.toThrow(/not a valid XLSX/)
    const bare = new JSZip()
    bare.file('x.txt', 'x')
    await expect(xlsxToIndex(await bare.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/xl\/workbook\.xml/)
    const book = await makeXlsx([{ name: 'S', cells: table(3) }])
    const evil = await JSZip.loadAsync(book)
    evil.file('../evil.xml', 'x')
    await expect(xlsxToIndex(await evil.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/unsafe path/)
    await expect(xlsxToIndex(book, { maxUncompressedBytes: 200 })).rejects.toThrow(/too large/)
    await expect(xlsxToIndex(book, { maxCells: 5 })).rejects.toThrow(/more than 5 cells/)
  })

  it('[R-ING-16] a worksheet relationship may not leave the xl/ folder', async () => {
    const zip = await JSZip.loadAsync(await makeXlsx([{ name: 'S', cells: table(2) }]))
    const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string')
    zip.file('xl/_rels/workbook.xml.rels', rels.replace('worksheets/sheet1.xml', '/docProps/core.xml'))
    await expect(xlsxToIndex(await zip.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/outside xl\//)
  })
})
