const synonyms=[
 ['主鍵','主索引鍵','主碼','primary key'],['外鍵','外來鍵','外部索引鍵','外碼','foreign key'],
 ['資料庫','數據庫','database'],['資料表','數據表','table'],['欄位','欄名','column'],
 ['離群值','極端值','異常值','outlier'],['中位數','median'],['平均數','算術平均','平均值','mean'],
 ['關聯','relation'],['索引','index'],['字典','dictionary'],['清單','list'],['正規化','normalization'],
 ['原始來源','原始出處'],['交叉查證','交叉驗證']
];
const inquiry=/請問|請教|請說明|請解釋|告訴我|可以說明|可以解釋|能不能說明|有什麼|有何|有哪些|哪裡|怎麼|怎樣|如何|為什麼|為何|什麼叫|什麼意思|什麼|甚麼|是指|意思|說明|解釋|定義|差別|差異|不同|區別|比較|例如|舉例|例子|用途|用來|是否|能不能|可不可以|會不會|可否|以及|與|和|的|了|嗎|呢|是|跟|叫做|what\s+is|what\s+are|how\s+to|how\s+does|differences?\s+between|\b(?:explain|define|please|and|or|the|is|a|why|how|does|do|can|be)\b/g;
const followup=/^(那|它|他們|兩者|請舉例|舉個例|再舉|例如呢|可以舉例)|(?:這個|這種|上面|剛才|這兩個|it\b)/i;
const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh-Hant',{granularity:'word'}):null;
export function normalizeLanguage(text){
 let value=String(text??'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
 for(const [word,...other] of synonyms)for(const alias of other)value=/^[a-z ]+$/.test(alias)?
  value.replace(new RegExp('\\b'+alias+'\\b','g'),word):value.replaceAll(alias,word);
 return value;
}
const clean=text=>normalizeLanguage(text).replace(/^(?:請問|請教|請說明|可以解釋一下|請解釋一下|please\s+)/,'')
 .replace(/[？?！!。．.]+$/u,'').trim();
function grams(text){
 const set=new Set();
 for(const word of normalizeLanguage(text).match(/[a-z0-9_]+|[\p{Script=Han}]+/gu)||[]){
  if(/^[a-z0-9_]+$/i.test(word)){set.add(word);continue;}
  for(let i=0;i+1<word.length;i++)set.add(word.slice(i,i+2));
 }
 return set;
}
const lexical=text=>normalizeLanguage(text).replace(inquiry,' ').replace(/[？?！!。．,，、；;]+/gu,' ').trim();
function distinctive(text){
 let content=lexical(text);
 if(!content)return [];
 const anchors=[];
 for(const [known] of synonyms){
  if(content.includes(known)){anchors.push(known);content=content.replaceAll(known,' ');}
 }
 const words=segmenter?Array.from(segmenter.segment(content)).filter(x=>x.isWordLike).map(x=>x.segment):
   content.match(/[a-z0-9_]+|[\p{Script=Han}]{2,}/gu)||[];
 return [...new Set([...anchors,...words.filter(word=>word.length>=2&&!/^(?:這樣|這個|比較|這種|兩者|我們|大家|可能|可以|應該|會用|受到|還有|影響|介紹|舉個|簡單|方式)$/u.test(word))])];
}
function intent(text){
 if(/例子|舉例|例如|examples?/.test(text))return 'example';
 if(/差別|差異|不同|區別|比較|differences?|compare/.test(text))return 'compare';
 if(/為什麼|為何|原因|why/.test(text))return 'why';
 if(/怎麼|如何|步驟|怎樣|how/.test(text))return 'how';
 if(/用途|有什麼用|用來|purpose/.test(text))return 'use';
 if(/什麼|甚麼|定義|意思|解釋|說明|definition|what is|what are/.test(text))return 'define';
 if(/是否|能不能|會不會|可不可以|嗎|\bcan\b|\bdoes\b/.test(text))return 'yes-no';
 return 'other';
}
export function faqKey(text){
 const normalized=clean(text);
 return normalized.replace(/\s+/g,' ');
}
export function faqSignature(text){
 const normalized=normalizeLanguage(text);
 return {
  intent:intent(normalized),
  negations:(normalized.match(/不能|不會|不可|不是|不要|不必|無法|不得|\bnot\b|\bnever\b|\bwithout\b/g)||[]).sort().join('|'),
  numbers:(normalized.match(/\d+(?:\.\d+)?%?|[零一二兩三四五六七八九十百千萬]+(?=[筆次人個倍秒年])/g)||[]).join('|'),
  terms:distinctive(normalized).sort(),
  core:lexical(normalized).replace(/\s+/g,''),
 };
}
export function faqSimilarity(a,b){
 if(a.intent!==b.intent||a.numbers!==b.numbers||a.negations!==b.negations||!a.core||!b.core)return 0;
 if(a.core===b.core)return 1;
 if(a.intent==='other'||a.intent==='yes-no'||a.intent==='compare')return 0;
 const ta=new Set(a.terms),tb=new Set(b.terms);
 if(!ta.size||!tb.size||a.terms.some(t=>!tb.has(t))||b.terms.some(t=>!ta.has(t)))return 0;
 const ga=grams(a.core),gb=grams(b.core);
 if(!ga.size||!gb.size)return 0;
 const same=[...ga].filter(g=>gb.has(g)).length;
 return 2*same/(ga.size+gb.size);
}
export function questionError(question){
 if(typeof question!=='string'||!question.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd\uD800-\uDFFF]/u.test(question))
  return {code:'QUESTION_INVALID',message:'請輸入可辨識的文字問題。'};
 if(Array.from(question.trim()).length>50)return {code:'QUESTION_TOO_LONG',message:'每則問題最多 50 字，請縮短後再送出。'};
 return null;
}
export function noMatch(code){
 return {status:'no_match',code,mode:'insufficient',answer:code==='NO_INDEX'?
  '資料不足以回答：這門課目前沒有可搜尋的教材。請等影片完成處理，或請老師補充字幕。':
  '資料不足以回答：這門課沒有找到足夠相關的教材。可以換用課堂中的關鍵字，再問一次。',sources:[]};
}
function affectsMatch(term,doc,documentGrams){
 if(doc.includes(term))return true;
 const termGrams=grams(term);
 return term.length>=3&&termGrams.size>1&&[...termGrams].every(g=>documentGrams.has(g));
}
export function retrievalQuestion(question,history=[]){
 const previous=history.filter(row=>row.question).at(-1)?.question||'';
 return followup.test(question)&&previous?String(previous)+' '+question:question;
}
export function findEvidence(rows,question,history=[]){
 const fixed=retrievalQuestion(question,history);
 const tokens=grams(lexical(fixed)),terms=distinctive(fixed);
 if(!tokens.size||!terms.length)return [];
 const docs=rows.map(row=>({row,text:normalizeLanguage(row.text),title:normalizeLanguage(row.title)}))
  .map(doc=>({...doc,gram:grams(doc.text)}));
 const idf=new Map([...tokens].map(token=>[token,1+Math.log((docs.length+1)/(1+docs.filter(doc=>doc.gram.has(token)).length))]));
 const ranked=docs.map(doc=>{
  const common=[...tokens].filter(t=>doc.gram.has(t));
  const coverage=common.length/tokens.size;
  const exact=terms.filter(t=>doc.text.includes(t)).length;
  return {...doc,score:common.reduce((n,t)=>n+idf.get(t),exact*1.3),coverage};
 }).filter(d=>d.coverage>=.18&&terms.some(term=>affectsMatch(term,d.text,d.gram))).sort((a,b)=>b.score-a.score).slice(0,6);
 if(!ranked.length)return [];
 const anchors=terms.filter(term=>ranked.some(d=>affectsMatch(term,d.text,d.gram)));
 if(anchors.length!==terms.length)return [];
 const union=new Set(ranked.flatMap(doc=>[...doc.gram]).filter(g=>tokens.has(g)));
 if(union.size/tokens.size<.48)return [];
 return ranked.slice(0,4).map(d=>d.row);
}
export function officialSources(selection){
 return selection.map(({row,excerpt},i)=>({
  number:i+1,segment_id:row.segment_id,video_id:row.video_id,title:row.title,start:row.start,end:row.end,text:row.text,
  excerpt:excerpt||row.text
 }));
}
export function composeAnswer(selected,mode){
 const sources=officialSources(selected);
 return {status:'answered',mode,sources,answer:'依課程教材：\n'+sources.map(s=>'〔'+s.number+'〕'+s.excerpt).join('\n')};
}

