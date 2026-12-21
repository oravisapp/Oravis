import{a as O}from"./chunk-XFCT3HNO.js";import{a as I}from"./chunk-TKM5Z3C5.js";import{a as g}from"./chunk-QKUO6X6V.js";import{a as T}from"./chunk-QI3MDKEO.js";import{a as F}from"./chunk-VYI7RXDX.js";import"./chunk-INY4NP6Y.js";import"./chunk-QGTLXK3G.js";import"./chunk-DGBWENPL.js";import"./chunk-SUWYTDVB.js";import{b as o,f as C}from"./chunk-4GFPGA46.js";import"./chunk-YBFIOLDT.js";import{a as D}from"./chunk-RYTD3JRR.js";import"./chunk-ZHC3AIQW.js";import"./chunk-4IYUUPZH.js";import"./chunk-MJ36FYNF.js";import{bb as x,rb as S,vb as b}from"./chunk-6KY46QHN.js";import{a as L,b as M}from"./chunk-H7JZH27K.js";import"./chunk-FHTYL5JR.js";import"./chunk-CNQU2A3L.js";import"./chunk-S6QXYXB3.js";import"./chunk-LFVEAAY6.js";import"./chunk-IO6YUXLT.js";import"./chunk-27T2WNLP.js";import"./chunk-GAKEOFMT.js";import"./chunk-ZZGJXCUD.js";import"./chunk-GBHGTAHN.js";import"./chunk-CP65U6EI.js";import{e as y}from"./chunk-MYQCVH5Z.js";var e=y(M(),1),r=y(L(),1),d=y(D(),1);var j="#8a63d2",N=({appName:m,loading:f,success:u,errorMessage:a,connectUri:t,onBack:s,onClose:n,onOpenFarcaster:i})=>(0,e.jsx)(F,d.isMobile||f?d.isIOS?{title:a?a.message:"Add a signer to Farcaster",subtitle:a?a.detail:`This will allow ${m} to add casts, likes, follows, and more on your behalf.`,icon:g,iconVariant:"loading",iconLoadingStatus:{success:u,fail:!!a},primaryCta:t&&i?{label:"Open Farcaster app",onClick:i}:void 0,onBack:s,onClose:n,watermark:!0}:{title:a?a.message:"Requesting signer from Farcaster",subtitle:a?a.detail:"This should only take a moment",icon:g,iconVariant:"loading",iconLoadingStatus:{success:u,fail:!!a},onBack:s,onClose:n,watermark:!0,children:t&&d.isMobile&&(0,e.jsx)(P,{children:(0,e.jsx)(I,{text:"Take me to Farcaster",url:t,color:j})})}:{title:"Add a signer to Farcaster",subtitle:`This will allow ${m} to add casts, likes, follows, and more on your behalf.`,onBack:s,onClose:n,watermark:!0,children:(0,e.jsxs)(R,{children:[(0,e.jsx)(V,{children:t?(0,e.jsx)(T,{url:t,size:275,squareLogoElement:g}):(0,e.jsx)($,{children:(0,e.jsx)(C,{})})}),(0,e.jsxs)(z,{children:[(0,e.jsx)(U,{children:"Or copy this link and paste it into a phone browser to open the Farcaster app."}),t&&(0,e.jsx)(O,{text:t,itemName:"link",color:j})]})]})}),P=o.div`
  margin-top: 24px;
`,R=o.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24px;
`,V=o.div`
  padding: 24px;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 275px;
`,z=o.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
`,U=o.div`
  font-size: 0.875rem;
  text-align: center;
  color: var(--privy-color-foreground-2);
`,$=o.div`
  position: relative;
  width: 82px;
  height: 82px;
`,ee={component:()=>{let{lastScreen:m,navigateBack:f,data:u}=b(),a=S(),{requestFarcasterSignerStatus:t,closePrivyModal:s}=x(),[n,i]=(0,r.useState)(void 0),[q,w]=(0,r.useState)(!1),[B,k]=(0,r.useState)(!1),h=(0,r.useRef)([]),c=u?.farcasterSigner;(0,r.useEffect)((()=>{let _=Date.now(),l=setInterval((async()=>{if(!c?.public_key)return clearInterval(l),void i({retryable:!0,message:"Connect failed",detail:"Something went wrong. Please try again."});c.status==="approved"&&(clearInterval(l),w(!1),k(!0),h.current.push(setTimeout((()=>s({shouldCallAuthOnSuccess:!1,isSuccess:!0})),1400)));let p=await t(c?.public_key),A=Date.now()-_;p.status==="approved"?(clearInterval(l),w(!1),k(!0),h.current.push(setTimeout((()=>s({shouldCallAuthOnSuccess:!1,isSuccess:!0})),1400))):A>3e5?(clearInterval(l),i({retryable:!0,message:"Connect failed",detail:"The request timed out. Try again."})):p.status==="revoked"&&(clearInterval(l),i({retryable:!0,message:"Request rejected",detail:"The request was rejected. Please try again."}))}),2e3);return()=>{clearInterval(l),h.current.forEach((p=>clearTimeout(p)))}}),[]);let v=c?.status==="pending_approval"?c.signer_approval_url:void 0;return(0,e.jsx)(N,{appName:a.name,loading:q,success:B,errorMessage:n,connectUri:v,onBack:m?f:void 0,onClose:()=>s(),onOpenFarcaster:()=>{v&&(window.location.href=v)}})}};export{ee as FarcasterSignerStatusScreen,N as FarcasterSignerStatusView,ee as default};
