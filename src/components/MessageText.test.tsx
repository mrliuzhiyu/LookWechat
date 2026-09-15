import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {MessageText,messageParts} from './MessageText';
import {ImageThumb} from './Media';
import type {ContentRecord} from '../domain/types';
describe('source message display',()=>{
  it('maps English and Chinese emoji to the same local resource',()=>{
    expect(messageParts('[LetMeSee]')[0].emoji).toEqual(messageParts('[让我看看]')[0].emoji);
    expect(renderToStaticMarkup(<MessageText text="[LetMeSee][微笑]"/>)).toContain('/emoji/LetMeSee.png');
  });
  it('preserves unknown tokens and never interprets message HTML',()=>{
    const text='人工内容[unknown-token]<img src=x onerror=alert(1)>\n第二行';
    expect(messageParts(text).map(p=>p.text).join('')).toBe(text);
    const html=renderToStaticMarkup(<MessageText text={text}/>);
    expect(html).toContain('[unknown-token]');expect(html).not.toContain('<img');
  });
  it('uses the animated original for stickers rather than the still thumbnail',()=>{
    const row={record:{kind:'other',details:{message_type:'sticker',visuals:[{status:'ready',preview_path:'data:image/gif;base64,R0lG',thumb_path:'data:image/webp;base64,V0VC'}]}}} as ContentRecord;
    const html=renderToStaticMarkup(<ImageThumb row={row}/>);
    expect(html).toContain('data:image/gif');expect(html).not.toContain('data:image/webp');
  });
});
