#import <PDFKit/PDFKit.h>
#include <string.h>
int studio_pdf_text(const unsigned char *data,size_t size,char *out,size_t capacity){
 @autoreleasepool{
  @try {
   PDFDocument *doc=[[PDFDocument alloc] initWithData:[NSData dataWithBytes:data length:size]];
   if(!doc||doc.isLocked||!doc.allowsCopying||doc.pageCount>64)return 0;
   NSString *text=doc.string;
   return text.length>0 && [text getCString:out maxLength:capacity encoding:NSUTF8StringEncoding];
  } @catch(NSException *exception){return 0;}
 }
}
int studio_scan_page(const unsigned char *data, size_t size, int page, unsigned char *out, size_t capacity){
 @autoreleasepool{
  @try {
   PDFDocument *doc=[[PDFDocument alloc] initWithData:[NSData dataWithBytes:data length:size]];
   if(!doc||doc.isLocked||!doc.allowsCopying||doc.pageCount>64||page<1||(NSUInteger)page>doc.pageCount)return 0;
   PDFPage *p=[doc pageAtIndex:page-1];
   NSImage *thumb=[p thumbnailOfSize:NSMakeSize(2200,2200) forBox:kPDFDisplayBoxMediaBox];
   NSBitmapImageRep *rep=[NSBitmapImageRep imageRepWithData:thumb.TIFFRepresentation];
   NSData *png=[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
   if(!png||png.length>capacity)return 0;
   memcpy(out,png.bytes,png.length);
   return (int)png.length;
  } @catch(NSException *exception){return 0;}
 }
}
