"use client";
import { Fragment, createElement, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {prepareContentFonts} from "@/lib/web-font-catalog";
import { paragraphBorderSides, validBulletGlyph, assetReference, assetImageUrl, isBookmarkLink, isSafeLink, isSafeColor, isSafeEmbeddedImage, equationHTML, contentToText, pageDimensions, readSectionOverrides, sectionBreakLabel } from '@converge/shared';
import {citationInlineRuns,readCitationBibliography,citationBibliographyRuns,citationEntryRuns} from '@converge/shared';
import {chipText,readChip,visualImage,visualText} from '@converge/shared';
import type { RichContent } from "@/lib/api";
import { ImagePreview } from './image-preview';

export function RichPreview({ content, change }: { content: RichContent; change?: { from: number; to: number; tone: 'added' | 'removed' } }) {
  const [fontNotice,setFontNotice]=useState('');
  useEffect(()=>{let alive=true;setFontNotice('');void prepareContentFonts(content).then(missing=>{if(alive&&missing.length)setFontNotice('Chưa tải được phông: '+missing.join(', ')+'. Bản xem có thể dùng phông thay thế.');}).catch(()=>{if(alive)setFontNotice('Không thể kiểm tra phông web.');});return()=>{alive=false;};},[content]);
  let offset = 0;
  const headings: RichContent[]=[];
  function collect(node:RichContent){if(node.type==='heading')headings.push(node);for(const child of node.content??[])collect(child);}
  collect(content);
  function render(node: RichContent, key: number | string): ReactNode {
    if (node.type === "text") {
      const value = node.text || "";
      const from = change ? Math.max(0, change.from - offset) : 0;
      const to = change ? Math.min(value.length, change.to - offset) : 0;
      offset += value.length;
      let text: ReactNode = change && from < to
        ? <>{value.slice(0, from)}<mark className={`merge-highlight-${change.tone}`}>{value.slice(from, to)}</mark>{value.slice(to)}</>
        : value;
      for (const mark of node.marks || []) {
        if (mark.type === "bold") text = <strong>{text}</strong>;
        if (mark.type === "italic") text = <em>{text}</em>;
        if (mark.type === "strike") text = <s>{text}</s>;
        if (mark.type === "scriptPosition") text = mark.attrs?.position === "sub" ? <sub>{text}</sub> : <sup>{text}</sup>;
        if (mark.type === "code") text = <code>{text}</code>;
        if (mark.type === 'underline') text = <u>{text}</u>;
        if (mark.type === 'highlight') text = <mark style={{ backgroundColor: isSafeColor(mark.attrs?.color) ? mark.attrs.color : '#fef08a' }}>{text}</mark>;
        if (mark.type === 'link' && isSafeLink(mark.attrs?.href)) text = isBookmarkLink(mark.attrs.href)
          ? <span className="internal-link-preview">{text}</span>
          : <a href={mark.attrs.href} target="_blank" rel="noopener noreferrer nofollow">{text}</a>;
        if (mark.type === 'textStyle') text = <span style={{ fontFamily: typeof mark.attrs?.fontFamily === 'string' ? mark.attrs.fontFamily : undefined, fontSize: typeof mark.attrs?.fontSize === 'string' ? mark.attrs.fontSize : undefined, color: isSafeColor(mark.attrs?.color) ? mark.attrs.color : undefined, backgroundColor: isSafeColor(mark.attrs?.backgroundColor) ? mark.attrs.backgroundColor : undefined }}>{text}</span>;
      }
      return <Fragment key={key}>{text}</Fragment>;
    }
    if (node.type === 'hardBreak') offset++;
    const children = node.content?.map((item, index) => render(item, `${key}-${index}`));
    const layout: CSSProperties = { textAlign: node.attrs?.textAlign as CSSProperties['textAlign'], lineHeight: typeof node.attrs?.paragraphLineHeight === 'number' ? node.attrs.paragraphLineHeight : undefined, marginTop: typeof node.attrs?.spaceBefore === 'number' ? node.attrs.spaceBefore : undefined, marginBottom: typeof node.attrs?.spaceAfter === 'number' ? node.attrs.spaceAfter : undefined, marginLeft: typeof node.attrs?.indentLeft === 'number' ? node.attrs.indentLeft : undefined, marginRight: typeof node.attrs?.indentRight === 'number' ? node.attrs.indentRight : undefined, textIndent: typeof node.attrs?.indentFirst === 'number' ? node.attrs.indentFirst : undefined };
    const a=node.attrs??{};
    if(typeof a.paragraphBackground==='string'&&/^#[0-9a-f]{6}$/i.test(a.paragraphBackground))layout.backgroundColor=a.paragraphBackground;
    if(typeof a.paragraphPadding==='number')layout.padding=a.paragraphPadding;
    if(typeof a.paragraphBorderWidth==='number'&&a.paragraphBorderWidth>0){
      const sides=paragraphBorderSides(a.paragraphBorderSides);
      const value=a.paragraphBorderWidth+'px '+(['solid','dashed','dotted','double'].includes(String(a.paragraphBorderStyle))?String(a.paragraphBorderStyle):'solid')+' '+(isSafeColor(a.paragraphBorderColor)?a.paragraphBorderColor:'#000000');
      if(sides.includes('top'))layout.borderTop=value;if(sides.includes('right'))layout.borderRight=value;if(sides.includes('bottom'))layout.borderBottom=value;if(sides.includes('left'))layout.borderLeft=value;
    }
    switch (node.type) {
      case 'documentPane': return <section key={key} className="document-pane-export"><h2>{String(a.title??'Tab')}</h2>{children}</section>;
      case 'citationInline': return <span key={key} className="citation-inline">{citationInlineRuns(a).map((r,j)=>r.italic?<em key={j}>{r.text}</em>:<span key={j}>{r.text}</span>)}</span>;
      case 'citationBibliography': {const b=readCitationBibliography(a);return b?<section key={key} className="citation-bibliography"><h2>{b.title}</h2>{citationBibliographyRuns(a).map((runs,i)=><p key={b.sources[i]!.id} className="citation-entry">{runs.map((r,j)=>r.italic?<em key={j}>{r.text}</em>:<span key={j}>{r.text}</span>)}</p>)}</section>:null;}
      case 'citationEntry': if(a.hidden===true)return null;return <p key={key} className="citation-entry">{citationEntryRuns(a).map((r,j)=>r.italic?<em key={j}>{r.text}</em>:<span key={j}>{r.text}</span>)}</p>;
      case 'smartChip': return <span key={key} className="document-smart-chip" data-chip-kind={readChip(a)?.kind} title={readChip(a)?.detail}>{chipText(a)}</span>;
      case 'drawingBlock': case 'chartBlock': {const kind=node.type==='drawingBlock'?'drawing':'chart';return <figure key={key} className="document-visual" data-visual-kind={kind}><img src={visualImage(kind,a.data)} alt={visualText(kind,a.data)}/></figure>;}
      case 'equationInline': return <span key={key} className="document-equation-inline" dangerouslySetInnerHTML={{__html:equationHTML(node.attrs?.latex,false)}} />;
      case 'equationBlock': return <div key={key} className="document-equation" dangerouslySetInnerHTML={{__html:equationHTML(node.attrs?.latex)}} />;
      case 'documentToc': return <div key={key} className="document-toc"><strong>Mục lục</strong><ol>{headings.filter(h=>Number(h.attrs?.level??1)>=Number(node.attrs?.minLevel??1)&&Number(h.attrs?.level??1)<=Number(node.attrs?.maxLevel??6)).map((h,i)=><li key={i} style={{marginLeft:Math.min(5,Math.max(0,Number(h.attrs?.level)-1))*16}}>{contentToText(h)}</li>)}</ol></div>;
      case 'pageBreak': return <div key={key} className="document-page-break" data-page-break="true" aria-label="Ngắt trang" />;
      case 'sectionBreak': {
        const { header, footer, numbers, geometry } = readSectionOverrides(node.attrs ?? {});
        const dimensions = geometry && pageDimensions(geometry);
        return <div key={key} className="section-break-preview">
          <div className="document-section-break" data-section-break={node.attrs?.kind} aria-label={sectionBreakLabel(node.attrs?.kind)} />
          <dl>
            <dt>Đầu trang</dt><dd>{header === null ? 'Theo phần trước' : header || 'Trống'}</dd>
            <dt>Chân trang</dt><dd>{footer === null ? 'Theo phần trước' : footer || 'Trống'}</dd>
            <dt>Số trang</dt><dd>{numbers === null ? 'Theo phần trước' : numbers ? 'Hiển thị' : 'Ẩn'}</dd>
            <dt>Khổ và lề</dt><dd>{geometry && dimensions ? `${dimensions.width} × ${dimensions.height} mm · Lề ${geometry.top}/${geometry.right}/${geometry.bottom}/${geometry.left} mm` : 'Theo phần trước'}</dd>
          </dl>
        </div>;
      }
      case 'footnote': return <span key={key} className="document-footnote" title="Chú thích">[Chú thích: {children}]</span>;
      case 'bookmark': {
        const label = typeof node.attrs?.label === 'string' ? node.attrs.label : '';
        return <span key={key} className="document-bookmark" title={label} aria-label={`Dấu trang ${label}`} />;
      }
      case 'inlineImage':
      case 'embeddedImage': return <ImagePreview key={key} attrs={a}/>;
      case "paragraph": return <p key={key} style={layout} data-paragraph-kind={a.paragraphKind??undefined}>{children || <br />}</p>;
      case "heading": return createElement(`h${Math.min(6, Math.max(1, Number(node.attrs?.level) || 2))}`, { key, style: layout }, children);
      case "bulletList": return <ul key={key} data-bullet-glyph={validBulletGlyph(a.bulletGlyph)?a.bulletGlyph:undefined} style={{listStyleType:validBulletGlyph(a.bulletGlyph)?JSON.stringify(a.bulletGlyph+' '):typeof a.listStyle==='string'?a.listStyle:undefined}}>{children}</ul>;
      case "orderedList": return <ol key={key} start={Number(a.start??1)} data-numbering-mode={a.numberingMode==='compound'?'compound':undefined} style={{listStyleType:typeof a.listStyle==='string'?a.listStyle:undefined,'--converge-outline-start':Math.max(0,Number(a.start??1)-1)} as React.CSSProperties}>{children}</ol>;
      case "taskList": return <ul key={key} data-type="taskList">{children}</ul>;
      case "taskItem": return <li key={key} data-checked={String(a.checked===true)}><label><input type="checkbox" checked={a.checked===true} disabled readOnly/></label><div>{children}</div></li>;
      case "listItem": return <li key={key}>{children}</li>;
      case "hardBreak": return <br key={key} />;
      case "blockquote": return <blockquote key={key}>{children}</blockquote>;
      case "codeBlock": return <pre key={key}><code>{children}</code></pre>;
      case 'horizontalRule': return <hr key={key} />;
      case 'table': {
        const columns = (node.content || []).reduce((largest, row) => Math.max(largest, (row.content || []).reduce((count, cell) => count + (Number(cell.attrs?.colspan) || 1), 0)), 1);
        return <div key={key} className="rich-preview-table" role="region" aria-label="Bảng trong tài liệu" tabIndex={0}><table style={{ minWidth: `${columns * 96}px` }}><tbody>{children}</tbody></table></div>;
      }
      case 'tableRow': return <tr key={key}>{children}</tr>;
      case 'tableCell': return <td key={key} colSpan={Number(node.attrs?.colspan) || 1} rowSpan={Number(node.attrs?.rowspan) || 1}>{children}</td>;
      case 'tableHeader': return <th key={key} colSpan={Number(node.attrs?.colspan) || 1} rowSpan={Number(node.attrs?.rowspan) || 1}>{children}</th>;
      default: return <Fragment key={key}>{children}</Fragment>;
    }
  }
  return <div className="rich-preview">{fontNotice&&<p role="status" className="muted">{fontNotice}</p>}{render(content, "root")}</div>;
}
