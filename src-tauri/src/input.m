#import <AVFoundation/AVFoundation.h>
#include <AudioToolbox/AudioToolbox.h>
#include <CoreAudio/CoreAudio.h>
#include <stdatomic.h>

// Single producer, read-only published prefix. Control calls are serialized by
// the Rust session mutex. No allocation, IPC or blocking on the audio thread.
#define LIMIT (6 * 48000)
static AudioQueueRef queue;
static int16_t input[LIMIT];
static _Atomic unsigned count;
static _Atomic bool interrupted;
static bool timed;
static double nextFrame;

int studio_permission(bool request) {
    AVAuthorizationStatus status=[AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    if (status==AVAuthorizationStatusAuthorized) return 1;
    if (status!=AVAuthorizationStatusNotDetermined) return -1;
    if (request) [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted){(void)granted;}];
    return 0;
}

static CFStringRef property(AudioDeviceID dev, AudioObjectPropertySelector selector) {
    AudioObjectPropertyAddress addr={selector,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    UInt32 size=sizeof(CFStringRef);
    CFStringRef value=NULL;
    if (AudioObjectGetPropertyData(dev,&addr,0,NULL,&size,&value)!=noErr) return NULL;
    return value;
}

unsigned studio_inputs(AudioDeviceID *dest, unsigned capacity) {
    AudioObjectPropertyAddress addr={kAudioHardwarePropertyDevices,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    UInt32 size=capacity*sizeof(*dest);
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject,&addr,0,NULL,&size,dest)!=noErr) return 0;
    unsigned n=0;
    addr.mSelector=kAudioDevicePropertyStreams;
    addr.mScope=kAudioDevicePropertyScopeInput;
    for(unsigned i=0;i<size/sizeof(*dest);i++) {
        UInt32 bytes=0;
        if(AudioObjectGetPropertyDataSize(dest[i],&addr,0,NULL,&bytes)==noErr && bytes)
            dest[n++]=dest[i];
    }
    return n;
}

void studio_input_label(AudioDeviceID dev,char *dest,unsigned capacity) {
    CFStringRef name=property(dev,kAudioObjectPropertyName);
    if(!name)return;
    if(!CFStringGetCString(name,dest,capacity,kCFStringEncodingUTF8))dest[0]=0;
    CFRelease(name);
}

static void append(const int16_t *data,unsigned n,bool valid,double frame) {
    unsigned offset=atomic_load(&count);
    if(atomic_load(&interrupted))return;
    if(valid && timed && fabs(frame-nextFrame)>1) {
        atomic_store(&interrupted,true);
        return;
    }
    timed=valid;
    nextFrame=frame+n;
    n=MIN(n,LIMIT-offset);
    memcpy(input+offset,data,n*sizeof(int16_t));
    atomic_store(&count,offset+n);
}
static void receive(void *ctx,AudioQueueRef q,AudioQueueBufferRef buf,
                    const AudioTimeStamp *stamp,UInt32 packets,const AudioStreamPacketDescription *desc) {
    (void)ctx; (void)packets; (void)desc;
    append(buf->mAudioData,buf->mAudioDataByteSize/2,stamp->mFlags & kAudioTimeStampSampleTimeValid,stamp->mSampleTime);
    if(!atomic_load(&interrupted)&&atomic_load(&count)<LIMIT &&
       AudioQueueEnqueueBuffer(q,buf,0,NULL)!=noErr)atomic_store(&interrupted,true);
}

void studio_end(void) {
    if(queue) AudioQueueDispose(queue,true);
    queue=NULL;
    memset(input,0,sizeof(input));
    atomic_store(&count,0);
    atomic_store(&interrupted,false);
    timed=false;
}

int studio_begin(AudioDeviceID dev) {
    AudioStreamBasicDescription format={
        .mSampleRate=48000,.mFormatID=kAudioFormatLinearPCM,
        .mFormatFlags=kLinearPCMFormatFlagIsSignedInteger|kLinearPCMFormatFlagIsPacked,
        .mBytesPerPacket=2,.mFramesPerPacket=1,.mBytesPerFrame=2,.mChannelsPerFrame=1,.mBitsPerChannel=16
    };
    OSStatus status=AudioQueueNewInput(&format,receive,NULL,NULL,NULL,0,&queue);
    if(status!=noErr)return status;
    if(dev) {
        CFStringRef uid=property(dev,kAudioDevicePropertyDeviceUID);
        if(!uid)return -1;
        status=AudioQueueSetProperty(queue,kAudioQueueProperty_CurrentDevice,&uid,sizeof(uid));
        CFRelease(uid);
        if(status!=noErr)return status;
    }
    for(int i=0;i<4;i++) {
        AudioQueueBufferRef buf;
        if((status=AudioQueueAllocateBuffer(queue,4096,&buf))!=noErr)return status;
        if((status=AudioQueueEnqueueBuffer(queue,buf,0,NULL))!=noErr)return status;
    }
    return AudioQueueStart(queue,NULL);
}
unsigned studio_read(unsigned from,int16_t *out,unsigned cap,bool *gap) {
    *gap=atomic_load(&interrupted);
    unsigned end=atomic_load(&count);
    if(from>=end)return 0;
    unsigned n=MIN(end-from,cap);
    memcpy(out,input+from,n*sizeof(int16_t));
    return n;
}
// Used by the Rust unit test only. The test never opens a device.
void studio_simulate(const int16_t *data,unsigned n,double frame) {
    append(data,n,true,frame);
}
