import emojiMap from '../domain/wechat-emoji.json';
type Emoji = {label:string;file?:string;position?:number[]};
const emojis:Record<string,Emoji> = emojiMap;
export function messageParts(text:string) {
  return text.split(/(\[[^\[\]\r\n]{1,32}\])/g).filter(Boolean).map(text=>({text,emoji:emojis[text]}));
}
export function MessageText({text}:{text:string}) {
  return <>{messageParts(text).map(({text,emoji},index)=>!emoji ? text : emoji.file ?
    <img key={index} className="wechat-emoji" src={`/emoji/${emoji.file}`} alt={text} title={emoji.label}/> :
    <span key={index} role="img" className="wechat-emoji wechat-emoji-sprite" aria-label={text} title={emoji.label}
      style={{backgroundPosition:`${emoji.position![0]*.375}px ${emoji.position![1]*.375}px`}}/>)}</>;
}
