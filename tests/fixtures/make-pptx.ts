import JSZip from 'jszip'

export type PptxObject =
  | { type: 'title' | 'text'; text: string | string[] }
  | { type: 'table'; rows: string[][] }
  | { type: 'chart'; title?: string; kind?: string; multiLevel?: boolean; categories: string[]; series: { name: string; values: (number | string)[]; ptCount?: number }[] }
  | { type: 'smartart' | 'connector' | 'picture' }
  | { type: 'group'; objects: PptxObject[] }

export interface PptxSlide {
  objects: PptxObject[]
  notes?: string
  hidden?: boolean
}

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const paras = (text: string | string[]) =>
  (Array.isArray(text) ? text : [text]).map((t) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${esc(t)}</a:t></a:r></a:p>`).join('')

/** A minimal valid .pptx built in memory. Slide files are written in reverse order so presentation order must come from presentation.xml. */
export async function makePptx(slides: PptxSlide[], options: { order?: number[] } = {}): Promise<Buffer> {
  const zip = new JSZip()
  const charts: string[] = []
  let shapeId = 1
  const id = () => ++shapeId
  const slideRels: string[][] = slides.map(() => [])

  const shape = (o: PptxObject, slideIndex: number): string => {
    switch (o.type) {
      case 'title':
      case 'text':
        return `<p:sp><p:nvSpPr><p:cNvPr id="${id()}" name="${o.type}"/><p:cNvSpPr/><p:nvPr>${o.type === 'title' ? '<p:ph type="title"/>' : ''}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${paras(o.text)}</p:txBody></p:sp>`
      case 'table':
        return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id()}" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/>${o.rows
          .map((r) => `<a:tr h="100">${r.map((c) => `<a:tc><a:txBody><a:bodyPr/>${paras(c)}</a:txBody></a:tc>`).join('')}</a:tr>`)
          .join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
      case 'chart': {
        charts.push(chartXml(o))
        const rid = `rIdC${charts.length}`
        slideRels[slideIndex]!.push(`<Relationship Id="${rid}" Type="${REL}/chart" Target="../charts/chart${charts.length}.xml"/>`)
        return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id()}" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`
      }
      case 'smartart':
        return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id()}" name="Diagram"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rIdX" r:lo="rIdX" r:qs="rIdX" r:cs="rIdX"/></a:graphicData></a:graphic></p:graphicFrame>`
      case 'connector':
        return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id()}" name="Connector"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr/></p:cxnSp>`
      case 'picture':
        return `<p:pic><p:nvPicPr><p:cNvPr id="${id()}" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill/><p:spPr/></p:pic>`
      case 'group':
        return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id()}" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${o.objects.map((c) => shape(c, slideIndex)).join('')}</p:grpSp>`
    }
  }
  const chartXml = (o: Extract<PptxObject, { type: 'chart' }>) => {
    const cache = (vals: (number | string)[], count = vals.length, tag = 'strCache') =>
      `<c:${tag}><c:ptCount val="${count}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(String(v))}</c:v></c:pt>`).join('')}</c:${tag}>`
    const title = o.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${esc(o.title)}</a:t></a:r></a:p></c:rich></c:tx></c:title>` : ''
    return `<?xml version="1.0" encoding="UTF-8"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>${title}<c:plotArea><c:${o.kind ?? 'bar'}Chart>${o.series
      .map(
        (s, i) =>
          `<c:ser><c:idx val="${i}"/><c:tx><c:strRef><c:f/>${cache([s.name])}</c:strRef></c:tx><c:cat>${o.multiLevel ? `<c:multiLvlStrRef><c:f/><c:multiLvlStrCache><c:ptCount val="${o.categories.length}"/><c:lvl>${o.categories.map((v, k) => `<c:pt idx="${k}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:lvl></c:multiLvlStrCache></c:multiLvlStrRef>` : `<c:strRef><c:f/>${cache(o.categories)}</c:strRef>`}</c:cat><c:val><c:numRef><c:f/>${cache(s.values, s.ptCount ?? s.values.length, 'numCache')}</c:numRef></c:val></c:ser>`
      )
      .join('')}</c:${o.kind ?? 'bar'}Chart></c:plotArea></c:chart></c:chartSpace>`
  }

  const n = slides.length
  const files: [string, string][] = []
  slides.forEach((slide, i) => {
    const body = slide.objects.map((o) => shape(o, i)).join('')
    if (slide.notes !== undefined) {
      slideRels[i]!.push(`<Relationship Id="rIdN" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide${i + 1}.xml"/>`)
      files.push([
        `ppt/notesSlides/notesSlide${i + 1}.xml`,
        `<?xml version="1.0" encoding="UTF-8"?><p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="img"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${paras(slide.notes)}</p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="4" name="num"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="5"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:fld id="{1}" type="slidenum"><a:t>${i + 1}</a:t></a:fld></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`
      ])
    }
    files.push([`ppt/slides/slide${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8"?><p:sld ${NS}${slide.hidden ? ' show="0"' : ''}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${body}</p:spTree></p:cSld></p:sld>`])
    files.push([`ppt/slides/_rels/slide${i + 1}.xml.rels`, `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels[i]!.join('')}</Relationships>`])
  })
  for (const [path, content] of files.reverse()) zip.file(path, content)
  charts.forEach((c, i) => zip.file(`ppt/charts/chart${i + 1}.xml`, c))
  const order = options.order ?? slides.map((_, i) => i + 1)
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`)
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`)
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8"?><p:presentation ${NS}><p:sldIdLst>${order.map((k, i) => `<p:sldId id="${256 + i}" r:id="rIdS${k}"/>`).join('')}</p:sldIdLst></p:presentation>`)
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Array.from({ length: n }, (_, i) => `<Relationship Id="rIdS${i + 1}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}
