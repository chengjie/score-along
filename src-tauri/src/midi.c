#include <CoreMIDI/CoreMIDI.h>
#include <stdbool.h>

// CoreMIDI translates devices to MIDI 1.0 UMP. No MIDI output is created.
extern void studio_event(uint32_t generation, uint32_t word);
static MIDIClientRef client;
static MIDIPortRef port;
static MIDIEndpointRef source;
uint32_t studio_source(uint32_t i, char *label, size_t cap) {
    if (i>=MIDIGetNumberOfSources()) return 0;
    MIDIEndpointRef endpoint=MIDIGetSource(i);
    CFStringRef name=NULL;
    if (MIDIObjectGetStringProperty(endpoint,kMIDIPropertyDisplayName,&name)==noErr && name) {
        if (!CFStringGetCString(name,label,cap,kCFStringEncodingUTF8)) label[0]=0;
        CFRelease(name);
    }
    return endpoint;
}
bool studio_connect(uint32_t endpoint,uint32_t generation) {
    if (port) {
        MIDIPortDisconnectSource(port,source);
        MIDIPortDispose(port);
        port=0;
        source=0;
    }
    if (!endpoint) return true;
    if (!client && MIDIClientCreate(CFSTR("ScoreAlong"),NULL,NULL,&client)!=noErr) return false;
    OSStatus rc=MIDIInputPortCreateWithProtocol(client,CFSTR("Practice"),kMIDIProtocol_1_0,&port,
      ^(const MIDIEventList *events,void *ref) {
        (void)ref;
        const MIDIEventPacket *p=&events->packet[0];
        const unsigned sizes[]={1,1,1,2,2,4,1,1,2,2,2,3,3,4,4,4};
        for (unsigned i=0;i<events->numPackets;i++,p=MIDIEventPacketNext(p)) {
            for (unsigned j=0;j<p->wordCount;) {
                uint32_t word=p->words[j];
                if ((word>>28)==2) studio_event(generation,word);
                j+=sizes[word>>28];
            }
        }
      });
    if (rc!=noErr) return false;
    if (MIDIPortConnectSource(port,endpoint,NULL)!=noErr) {
        MIDIPortDispose(port);
        port=0;
        return false;
    }
    source=endpoint;
    return true;
}
