ObjC.import('PDFKit');
function run(argv) {
  return argv.map(path => {
    const document = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(path));
    return JSON.stringify({path, text: ObjC.unwrap(document.string) || ''});
  }).join('\n');
}
