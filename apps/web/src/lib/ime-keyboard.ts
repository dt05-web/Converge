/** Some IMEs/browser event paths report keyCode 229 without isComposing.
 * Never route these keys into application shortcuts or commit composition.
 */
export function isIMEKey(event: {isComposing?:boolean;keyCode?:number;key?:string}, editorComposing=false) {
 return editorComposing || event.isComposing===true || event.keyCode===229 || event.key==='Process';
}
