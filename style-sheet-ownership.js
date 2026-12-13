/* A browser filter sheet stays native and does not belong to app styling. */
(() => {
 'use strict';
 const browserSheets = new WeakSet();

 function isBrowserStyle(node) {
  if (node?.localName !== 'style' || node.id !== 'AlookElementHide') return false;
  if (node.sheet) browserSheets.add(node.sheet);
  return true;
 }

 function isBrowserOwned(source) {
  if (!source) return false;
  if (source.nodeType === 1) return isBrowserStyle(source);

  // CSSOM callbacks can carry a detached sheet or the sheet of an @import.
  // Preserve the ownership of an already identified sheet after detachment.
  for (let sheet = source; sheet; sheet = sheet.ownerRule?.parentStyleSheet) {
   if (browserSheets.has(sheet) || isBrowserStyle(sheet.ownerNode)) {
    browserSheets.add(source);
    return true;
   }
  }
  return false;
 }

 window.MimaStyleSheetOwnership = Object.freeze({isBrowserOwned});
})();
