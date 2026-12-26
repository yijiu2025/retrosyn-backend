import{c as n,r}from"./main-BDskIsM4.js";import{f as i,u as l,g as m,h as p,i as t,B as u,l as d,t as f,m as y,c as g}from"./_plugin-vue_export-helper-DByZRaas.js";import{L as h}from"./lock-keyhole-DtymovVo.js";/**
 * @license lucide-vue-next v0.468.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const L=n("FilterIcon",[["polygon",{points:"22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3",key:"1yg77f"}]]),k=["title"],N=i({__name:"ReadOnlyTag",props:{code:{},scope:{}},setup(e){const{t:o}=l(),s=e,a=r(),c=g(()=>!a.hasPermission(s.code));return(_,x)=>c.value?(m(),p("span",{key:0,class:"tag tag--info",title:e.scope?`当前账号只能查看${e.scope}，不能修改`:t(o)("当前账号只有查看权限，不能修改")},[u(t(h),{size:12}),d(" "+f(t(o)("只读")),1)],8,k)):y("",!0)}});export{L as F,N as _};
