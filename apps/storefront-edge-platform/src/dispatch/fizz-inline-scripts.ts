const FIZZ_RAF_BOOTSTRAP =
  'requestAnimationFrame(function(){$RT=performance.now()})';

const FIZZ_RS_DEF =
  '$RS=function(a,b){a=document.getElementById(a);b=document.getElementById(b);for(a.parentNode.removeChild(a);a.firstChild;)b.parentNode.insertBefore(a.firstChild,b);b.parentNode.removeChild(b)};';

const FIZZ_RC_DEF =
  '$RB=[];$RV=function(a){$RT=performance.now();for(var b=0;b<a.length;b+=2){var c=a[b],e=a[b+1];null!==e.parentNode&&e.parentNode.removeChild(e);var f=c.parentNode;if(f){var g=c.previousSibling,h=0;do{if(c&&8===c.nodeType){var d=c.data;if("/$"===d||"/&"===d)if(0===h)break;else h--;else"$"!==d&&"$?"!==d&&"$~"!==d&&"$!"!==d&&"&"!==d||h++}d=c.nextSibling;f.removeChild(c);c=d}while(c);for(;e.firstChild;)f.insertBefore(e.firstChild,c);g.data="$";g._reactRetry&&requestAnimationFrame(g._reactRetry)}}a.length=0};\n$RC=function(a,b){if(b=document.getElementById(b))(a=document.getElementById(a))?(a.previousSibling.data="$~",$RB.push(a,b),2===$RB.length&&("number"!==typeof $RT?requestAnimationFrame($RV.bind(null,$RB)):(a=performance.now(),setTimeout($RV.bind(null,$RB),2300>a&&2E3<a?2300-a:$RT+300-a)))):b.parentNode.removeChild(b)};';

const FIZZ_RX_DEF_CANARY =
  '$RX=function(b,c,d,e,f){var a=document.getElementById(b);a&&(b=a.previousSibling,b.data="$!",a=a.dataset,null!=c&&(a.dgst=c),d&&(a.msg=d),e&&(a.stck=e),f&&(a.cstck=f),b._reactRetry&&b._reactRetry())};';

const FIZZ_RX_DEF_STABLE =
  '$RX=function(b,c,d,e,f){var a=document.getElementById(b);a&&(b=a.previousSibling,b.data="$!",a=a.dataset,c&&(a.dgst=c),d&&(a.msg=d),e&&(a.stck=e),f&&(a.cstck=f),b._reactRetry&&b._reactRetry())};';

const FIZZ_RR_DEF =
  '$RM=new Map;$RR=function(n,w,p){function u(q){this._p=null;q()}for(var r=new Map,t=document,h,b,e=t.querySelectorAll("link[data-precedence],style[data-precedence]"),v=[],k=0;b=e[k++];)"not all"===b.getAttribute("media")?v.push(b):("LINK"===b.tagName&&$RM.set(b.getAttribute("href"),b),r.set(b.dataset.precedence,h=b));e=0;b=[];var l,a;for(k=!0;;){if(k){var f=p[e++];if(!f){k=!1;e=0;continue}var c=!1,m=0;var d=f[m++];if(a=$RM.get(d)){var g=a._p;c=!0}else{a=t.createElement("link");a.href=d;a.rel=\n"stylesheet";for(a.dataset.precedence=l=f[m++];g=f[m++];)a.setAttribute(g,f[m++]);g=a._p=new Promise(function(q,x){a.onload=u.bind(a,q);a.onerror=u.bind(a,x)});$RM.set(d,a)}d=a.getAttribute("media");!g||d&&!matchMedia(d).matches||b.push(g);if(c)continue}else{a=v[e++];if(!a)break;l=a.getAttribute("data-precedence");a.removeAttribute("media")}c=r.get(l)||h;c===h&&(h=a);r.set(l,a);c?c.parentNode.insertBefore(a,c.nextSibling):(c=t.head,c.insertBefore(a,c.firstChild))}if(p=document.getElementById(n))p.previousSibling.data=\n"$~";Promise.all(b).then($RC.bind(null,n,w),$RX.bind(null,n,"CSS failed to load"))};';

const FIZZ_EXACT_PREAMBLES = [
  FIZZ_RS_DEF,
  FIZZ_RC_DEF,
  FIZZ_RX_DEF_CANARY,
  FIZZ_RX_DEF_STABLE,
  FIZZ_RR_DEF,
] as const;

function parseCallTupleArgs(expr: string, fnPrefix: string): unknown[] | null {
  if (!expr.startsWith(fnPrefix) || !expr.endsWith(')')) return null;
  const inner = expr.slice(fnPrefix.length, -1).trim();
  if (!inner) return null;
  try {
    const parsed = JSON.parse(`[${inner}]`) as unknown;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isFizzCallInstruction(expr: string): boolean {
  const rcArgs =
    parseCallTupleArgs(expr, '$RC(') ?? parseCallTupleArgs(expr, '$RS(');
  if (rcArgs) {
    return (
      rcArgs.length === 2 &&
      typeof rcArgs[0] === 'string' &&
      typeof rcArgs[1] === 'string'
    );
  }
  const rxArgs = parseCallTupleArgs(expr, '$RX(');
  if (rxArgs) {
    return (
      rxArgs.length >= 1 &&
      rxArgs.length <= 5 &&
      typeof rxArgs[0] === 'string' &&
      rxArgs.slice(1).every((a) => typeof a === 'string' || a === null)
    );
  }
  const rrArgs = parseCallTupleArgs(expr, '$RR(');
  if (rrArgs) {
    return (
      rrArgs.length === 3 &&
      typeof rrArgs[0] === 'string' &&
      typeof rrArgs[1] === 'string' &&
      Array.isArray(rrArgs[2]) &&
      rrArgs[2].every(
        (item) =>
          Array.isArray(item) && item.every((v) => typeof v === 'string')
      )
    );
  }
  return false;
}

/**
 * Recognizes exact React 19 / Next.js 16 Fizz Suspense streaming inline scripts
 * (`$RC`, `$RS`, `$RX`, `$RR`, and `$RT` frame-timestamp bootstrap) using exact
 * runtime preamble matching and JSON tuple argument parsing so arbitrary code
 * or appended statements after `;` can never obtain a CSP SHA-256 hash.
 */
export function isRecognizedReactFizzInlineScript(trimmed: string): boolean {
  if (trimmed.replace(/;+$/, '') === FIZZ_RAF_BOOTSTRAP) return true;
  let rest = `${trimmed};`;
  let consumedPreamble = false;
  while (true) {
    rest = rest.replace(/^[\s;]+/, '');
    const matched = FIZZ_EXACT_PREAMBLES.find((def) => rest.startsWith(def));
    if (!matched) break;
    consumedPreamble = true;
    rest = rest.slice(matched.length);
  }
  const remainder = rest.replace(/^[\s;]+|[\s;]+$/g, '');
  if (remainder.length === 0) return consumedPreamble;
  return isFizzCallInstruction(remainder);
}
