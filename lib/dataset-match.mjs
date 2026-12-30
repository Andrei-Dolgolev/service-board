// One value identity for suggestions, opening counted rows and checking a whole field.
const unsafe=/(?:password|passwd|secret|token|credential|cookie|api.?key|auth(?!ors?(?:$|[_. -]))|private|email|telephone|phone|address|prompt|message|content|transcript|session|hash|fingerprint|embedding|vector|raw.?data|access.?key|signature|(?:^|_)key$)/i;
const metadata=/(?:^|[.\s_-])(?:status|state|type|kind|flag|mode|language|locale|region|country|currency|month|day|year|date|time|timestamp|created|updated|version|source|format|color|category|count|priority|platform|level|size|duration|score|rating)(?:$|[.\s_-])/i;
export const useful=s=>typeof s==='string'&&s.length>0&&s.length<=100&&!unsafe.test(s)&&!/[\p{C}@/\\]/u.test(s);
export function candidate(raw,name){
  if(typeof raw!=='string'||raw.length>192)return;
  const s=raw.trim();
  if(s.length<3||/[\p{C}@\\<>]|^\s*[/~{[]|^[a-z]:\/|^[\d.,+\s:%-]+$|^\d{4}[-/]\d\d[-/]\d\d|^[a-f0-9-]{24,}$|[a-z0-9_=-]{36,}|^(?:null|true|false|n\/a|none|unknown|other|undefined|unavailable|missing|untitled|default|no data|not available)$/iu.test(s))return;
  if(/^https?:\/\//i.test(s)){
    if(/[?#]/.test(s))return;
    try{
      const url=new URL(s);
      if(url.username||url.password||url.pathname==='/'||unsafe.test(url.pathname))return;
      return {key:url.href,display:s};
    }catch{return;}
  }
  if(metadata.test(name)||!/\p{L}/u.test(s)||/[/?#=&]/.test(s)||s.length>120||s.split(/\s+/).length>12)return;
  return {key:s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' '),display:s};
}


export function comparisonFilter({match,table,column,search}){
  if(match==null)return null;
  if(!match||typeof match!=='object'||Array.isArray(match)||Object.keys(match).some(k=>!['keys','rows','expected'].includes(k))||
     !useful(table)||!useful(column)||!Array.isArray(match.keys)||match.keys.length>2||!match.keys.every(useful)||
     !Number.isInteger(match.rows)||match.rows<0||match.rows>2048||
     !Number.isInteger(match.expected)||match.expected<0||match.expected>match.rows||!!match.rows!==!!match.expected)
    throw Error('Choose a value and field from the comparison.');
  const field=[column,...match.keys].join('.');
  const target=candidate(search,field);
  if(!target)throw Error('Choose a comparable value.');
  return raw=>{
    if(match.keys.length){
      if(typeof raw!=='string'||!raw.trimStart().startsWith('{'))return false;
      if(raw.length>32768){
        if(!match.rows)throw Error('This JSON field exceeds the check limit. The result is unknown.');
        return false;
      }
      try{raw=JSON.parse(raw);}catch{return false;}
      for(const key of match.keys){
        if(!raw||typeof raw!=='object'||Array.isArray(raw)||!Object.hasOwn(raw,key))return false;
        if(match.rows&&!Object.keys(raw).slice(0,40).includes(key))return false;
        raw=raw[key];
      }
    }
    return candidate(raw,field)?.key===target.key;
  };
}

export function checkedResult(page,{match}){
  if(!match)return page;
  if(match.rows&&page.total!==match.expected)
    throw Error('The sample has changed. Close this window and compare the files again.');
  return page;
}
