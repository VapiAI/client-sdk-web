import Vapi from "../vapi"; // Adjust the import path based on your project structure
import { client } from "../client";

const mockGetUserMedia = jest.fn();
beforeEach(() => {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent: 'test', mediaDevices: { getUserMedia: mockGetUserMedia } },
  });
  const track = { readyState: 'live', stop: jest.fn() };
  mockGetUserMedia.mockReset().mockResolvedValue({
    getAudioTracks: () => [track], getTracks: () => [track],
  });
});

// The DailyCall object the mocked daily-js factory hands back. It is read when
// createCallObject() is called, so each test installs its own fake first.
let mockDailyCall: any = null;

jest.mock("@daily-co/daily-js", () => {
  return {
    __esModule: true,
    default: {
      createCallObject: jest.fn(() => {
        return mockDailyCall;
      }),
    },
  };
});

jest.mock("../client", () => {
  return {
    client: {
      baseUrl: "",
      setSecurityData: () => {},
      call: {
        callControllerCreateWebCall: jest.fn(() => {
          return Promise.resolve({
            data: {
              id: "call_test",
              webCallUrl: "https://example.daily.co/test",
            },
          });
        }),
      },
    },
  };
});

// A DailyCall stand-in with only the members start()/reconnect() touch. The
// registered event handlers are kept so tests can fire Daily's events.
function createMockDailyCall(updateInputSettings: jest.Mock) {
  const handlers: Record<string, (event: any) => void> = {};
  const onceHandlers: Record<string, (event: any) => void> = {};
  return {
    handlers,
    onceHandlers,
    callClientId: "client_test",
    updateInputSettings,
    on: jest.fn((event: string, handler: (event: any) => void) => {
      handlers[event] = handler;
    }),
    once: jest.fn((event: string, handler: (event: any) => void) => {
      onceHandlers[event] = handler;
    }),
    join: jest.fn().mockResolvedValue(undefined),
    startRecording: jest.fn(),
    stopRecording: jest.fn(),
    destroy: jest.fn().mockResolvedValue(undefined),
    iframe: jest.fn().mockReturnValue(null),
    setLocalAudio: jest.fn(),
    localAudio: jest.fn(),
    startRemoteParticipantsAudioLevelObserver: jest.fn(),
    startLocalAudioLevelObserver: jest.fn(),
  };
}

type RejectionTracker = { handled: boolean };

// Jest runs test code in a vm sandbox that never delivers process-level
// "unhandledRejection" events, so an escaping rejection is asserted at its
// source instead: this wrapper records whether the SDK attaches a rejection
// handler anywhere on the chain it builds from the promise updateInputSettings()
// hands back. Without one, the rejection reaches the page unhandled.
function trackRejectionHandling(
  promise: Promise<unknown>,
  tracker: RejectionTracker
): any {
  return {
    then(onFulfilled?: any, onRejected?: any) {
      if (onRejected) {
        tracker.handled = true;
      }
      return trackRejectionHandling(
        promise.then(onFulfilled, onRejected),
        tracker
      );
    },
    catch(onRejected?: any) {
      tracker.handled = true;
      return trackRejectionHandling(promise.catch(onRejected), tracker);
    },
    finally(onFinally?: any) {
      return trackRejectionHandling(promise.finally(onFinally), tracker);
    },
  };
}

// Let the rejection handlers the SDK attached run before asserting on them.
async function flushRejections() {
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
}

describe("Vapi", () => {
  let vapi: Vapi;
  let mockCall: any;

  beforeEach(() => {
    // Mock the DailyCall object
    mockCall = {
      setLocalAudio: jest.fn(),
      localAudio: jest.fn(),
      destroy: jest.fn().mockResolvedValue(undefined),
      startRecording: jest.fn(),
      stopRecording: jest.fn(),
    };
    // Initialize Vapi instance and inject the mock
    vapi = new Vapi("dummy_token");
    vapi["call"] = mockCall; // Assuming you have a way to set this for testing
  });

  describe("setMuted", () => {
    it("should mute the audio", () => {
      vapi["setMuted"](true);
      expect(mockCall.setLocalAudio).toHaveBeenCalledWith(false);
    });

    it("should unmute the audio", () => {
      vapi["setMuted"](false);
      expect(mockCall.setLocalAudio).toHaveBeenCalledWith(true);
    });

    it("should handle errors when call object is not available", () => {
      vapi["call"] = null; // Simulate call object not being available
      expect(() => vapi["setMuted"](true)).toThrow(
        "Call object is not available."
      );
    });
  });

  describe("isMuted", () => {
    it("should return false if false", () => {
      mockCall.localAudio.mockReturnValue(false); // Initially not muted
      const res = vapi.isMuted();
      expect(res).toBe(true);
    });

    it("should return true if true", () => {
      mockCall.localAudio.mockReturnValue(true); // Initially not muted
      const res = vapi.isMuted();
      expect(res).toBe(false);
    });

    it("should return false if no call in progress", () => {
      vapi["call"] = null; // Simulate call object not being available
      const res = vapi.isMuted();
      expect(res).toBe(false);
    });
  });

  describe("audio player access", () => {
    // The real element is built by buildAudioPlayer, which needs a DOM. These
    // tests cover everything downstream of that, which is where the reference
    // is kept, handed out, and dropped.
    const fakePlayer = () => ({ volume: 1 }) as HTMLAudioElement;

    it("should return null before any audio track has arrived", () => {
      expect(vapi.getAudioPlayer()).toBeNull();
    });

    it("should return the player once an audio track has arrived", () => {
      const player = fakePlayer();
      vapi["attachAudioPlayer"](player);
      expect(vapi.getAudioPlayer()).toBe(player);
    });

    it("should emit the player on the audio event", () => {
      const player = fakePlayer();
      const listener = jest.fn();
      vapi.on("audio", listener);

      vapi["attachAudioPlayer"](player);

      expect(listener).toHaveBeenCalledWith(player);
    });

    it("should store the player before emitting, so listeners can use it", () => {
      const player = fakePlayer();
      let seenDuringEvent: HTMLAudioElement | null = null;
      vapi.on("audio", () => {
        seenDuringEvent = vapi.getAudioPlayer();
      });

      vapi["attachAudioPlayer"](player);

      expect(seenDuringEvent).toBe(player);
    });
  });

  describe("setVolume", () => {
    it("should set the volume on the attached player", () => {
      const player = { volume: 1 } as HTMLAudioElement;
      vapi["attachAudioPlayer"](player);

      vapi.setVolume(0.25);

      expect(player.volume).toBe(0.25);
    });

    it("should do nothing when no audio track has arrived", () => {
      expect(() => vapi.setVolume(0.5)).not.toThrow();
    });

    // The DOM throws IndexSizeError outside 0-1, so clamp rather than hand
    // callers a browser exception from a setter.
    it("should clamp values above 1", () => {
      const player = { volume: 0.5 } as HTMLAudioElement;
      vapi["attachAudioPlayer"](player);

      vapi.setVolume(1.5);

      expect(player.volume).toBe(1);
    });

    it("should clamp values below 0", () => {
      const player = { volume: 0.5 } as HTMLAudioElement;
      vapi["attachAudioPlayer"](player);

      vapi.setVolume(-2);

      expect(player.volume).toBe(0);
    });

    // Clamping alone lets NaN through, and the DOM rejects a non-finite volume
    // with a TypeError. Untyped callers reach this via parseFloat("") and friends.
    it("should ignore NaN rather than writing it to the player", () => {
      const player = { volume: 0.5 } as HTMLAudioElement;
      vapi["attachAudioPlayer"](player);

      vapi.setVolume(NaN);

      expect(player.volume).toBe(0.5);
    });

    it("should ignore undefined from untyped callers", () => {
      const player = { volume: 0.5 } as HTMLAudioElement;
      vapi["attachAudioPlayer"](player);

      vapi.setVolume(undefined as unknown as number);

      expect(player.volume).toBe(0.5);
    });

    it("should not write to the player from a previous call after stop", async () => {
      const player = { volume: 1 } as HTMLAudioElement;
      vapi["attachAudioPlayer"](player);

      await vapi.stop();
      vapi.setVolume(0.25);

      expect(player.volume).toBe(1);
      expect(vapi.getAudioPlayer()).toBeNull();
    });
  });

  describe("startRecording", () => {
    it("should start a recording", () => {
      vapi.startRecording();
      expect(mockCall.startRecording).toHaveBeenCalledWith({
        width: 1280,
        height: 720,
        backgroundColor: "#FF1F2D3D",
        layout: { preset: "default" },
      });
    });

    it("uses an explicit recording resolution", () => {
      vapi.startRecording({ resolution: "1080p" });

      expect(mockCall.startRecording).toHaveBeenCalledWith({
        width: 1920,
        height: 1080,
        backgroundColor: "#FF1F2D3D",
        layout: { preset: "default" },
      });
    });

    it("should throw when call object is not available", () => {
      vapi["call"] = null; // Simulate call object not being available
      expect(() => vapi.startRecording()).toThrow(
        "Call object is not available."
      );
    });
  });

  describe("stopRecording", () => {
    it("should stop the recording", () => {
      vapi.stopRecording();
      expect(mockCall.stopRecording).toHaveBeenCalled();
    });

    it("should not throw when call object is not available", () => {
      vapi["call"] = null; // Simulate call object not being available
      expect(() => vapi.stopRecording()).not.toThrow();
    });
  });
});

// Daily applies input settings through its remotely loaded call machine, so a
// failure (e.g. Krisp's "KrispInitError: Canceled") arrives as a rejected
// promise. It must not escape to the page as an unhandled rejection, and it must
// stay observable on the SDK's own "error" event.
describe("Vapi audio processing failures", () => {
  const webCall = {
    id: "call_test",
    webCallUrl: "https://example.daily.co/test",
  };
  let tracker: RejectionTracker;
  let errors: any[];

  beforeEach(() => {
    tracker = { handled: false };
    errors = [];
  });

  afterEach(() => {
    mockDailyCall = null;
  });

  it("reports a rejected noise cancellation setup during start()", async () => {
    const updateInputSettings = jest.fn(() => {
      return trackRejectionHandling(
        Promise.reject(new Error("Canceled")),
        tracker
      );
    });
    mockDailyCall = createMockDailyCall(updateInputSettings as jest.Mock);
    const vapi = new Vapi("dummy_token");
    vapi.on("error", (error) => {
      errors.push(error);
    });

    const call = await vapi.start("dummy_assistant_id");
    await flushRejections();

    expect(updateInputSettings).toHaveBeenCalledWith({
      audio: { processor: { type: "noise-cancellation" } },
    });
    // Non-fatal: the call still starts.
    expect(call).not.toBeNull();
    expect(tracker.handled).toBe(true);
    const emitted = errors.find((error) => {
      return error?.type === "audio-processing-setup-error";
    });
    expect(emitted?.error?.message).toBe("Canceled");
  });

  it("reports a rejected processor reset during start()", async () => {
    const updateInputSettings = jest.fn((settings: any) => {
      if (settings?.audio?.processor?.type === "none") {
        return trackRejectionHandling(
          Promise.reject(new Error("Canceled")),
          tracker
        );
      }
      return Promise.resolve();
    });
    mockDailyCall = createMockDailyCall(updateInputSettings as jest.Mock);
    const vapi = new Vapi("dummy_token");
    vapi.on("error", (error) => {
      errors.push(error);
    });

    await vapi.start("dummy_assistant_id");
    mockDailyCall.handlers["nonfatal-error"]({ type: "audio-processor-error" });
    await flushRejections();

    expect(updateInputSettings).toHaveBeenCalledWith({
      audio: { processor: { type: "none" } },
    });
    expect(tracker.handled).toBe(true);
    const emitted = errors.find((error) => {
      return error?.type === "audio-processor-recovery-error";
    });
    expect(emitted?.error?.message).toBe("Canceled");
  });

  it("reports a rejected noise cancellation setup during reconnect()", async () => {
    const updateInputSettings = jest.fn(() => {
      return trackRejectionHandling(
        Promise.reject(new Error("Canceled")),
        tracker
      );
    });
    mockDailyCall = createMockDailyCall(updateInputSettings as jest.Mock);
    const vapi = new Vapi("dummy_token");
    vapi.on("error", (error) => {
      errors.push(error);
    });

    // Non-fatal: reconnect() resolves rather than rethrowing.
    await expect(vapi.reconnect(webCall)).resolves.toBeUndefined();
    await flushRejections();

    expect(updateInputSettings).toHaveBeenCalledWith({
      audio: { processor: { type: "noise-cancellation" } },
    });
    expect(tracker.handled).toBe(true);
    const emitted = errors.find((error) => {
      return error?.type === "audio-processing-setup-error";
    });
    expect(emitted?.error?.message).toBe("Canceled");
  });

  it("reports a rejected processor reset during reconnect()", async () => {
    const updateInputSettings = jest.fn((settings: any) => {
      if (settings?.audio?.processor?.type === "none") {
        return trackRejectionHandling(
          Promise.reject(new Error("Canceled")),
          tracker
        );
      }
      return Promise.resolve();
    });
    mockDailyCall = createMockDailyCall(updateInputSettings as jest.Mock);
    const vapi = new Vapi("dummy_token");
    vapi.on("error", (error) => {
      errors.push(error);
    });

    await vapi.reconnect(webCall);
    mockDailyCall.handlers["nonfatal-error"]({ type: "audio-processor-error" });
    await flushRejections();

    expect(updateInputSettings).toHaveBeenCalledWith({
      audio: { processor: { type: "none" } },
    });
    expect(tracker.handled).toBe(true);
    const emitted = errors.find((error) => {
      return error?.type === "audio-processor-recovery-error";
    });
    expect(emitted?.error?.message).toBe("Canceled");
  });
});

// Daily tears the local audio level observer down on any local track change, and
// its teardown closes the AudioContext that the observer's in-flight
// audioWorklet.addModule() is still loading into. Chrome and Firefox reject that
// load ("AbortError: Unable to load a worklet's module") and Daily responds by
// stopping the observer for the whole call. Enabling noise cancellation swaps the
// microphone track, so starting the observer before that swap loses the race.
// Upstream: https://github.com/daily-co/daily-js/issues/317
describe("Vapi local audio level observer", () => {
  const webCall = {
    id: "call_test",
    webCallUrl: "https://example.daily.co/test",
  };

  // A pending updateInputSettings() stands in for Krisp still initializing, so a
  // test can assert what the SDK does on each side of the track swap.
  function deferredInputSettings() {
    let settle = () => {};
    const pending = new Promise<void>((resolve) => {
      settle = () => resolve();
    });
    return { updateInputSettings: jest.fn(() => pending), settle };
  }

  afterEach(() => {
    mockDailyCall = null;
  });

  it("does not start the observer when nothing listens for local-volume-level", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");

    await vapi.start("dummy_assistant_id");
    await flushRejections();

    expect(mockDailyCall.startLocalAudioLevelObserver).not.toHaveBeenCalled();
    // The assistant's level is a separate observer and stays unconditional.
    expect(
      mockDailyCall.startRemoteParticipantsAudioLevelObserver
    ).toHaveBeenCalledWith(100);
  });

  it("starts the observer when a local-volume-level listener is registered", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");
    vapi.on("local-volume-level", () => {});

    await vapi.start("dummy_assistant_id");
    await flushRejections();

    expect(mockDailyCall.startLocalAudioLevelObserver).toHaveBeenCalledWith(100);
  });

  it("waits for the noise cancellation processor to settle before starting", async () => {
    const { updateInputSettings, settle } = deferredInputSettings();
    mockDailyCall = createMockDailyCall(updateInputSettings as jest.Mock);
    const vapi = new Vapi("dummy_token");
    vapi.on("local-volume-level", () => {});

    await vapi.start("dummy_assistant_id");
    await flushRejections();

    // Krisp is still initializing: starting now is what loses the race.
    expect(mockDailyCall.startLocalAudioLevelObserver).not.toHaveBeenCalled();

    settle();
    await flushRejections();

    expect(mockDailyCall.startLocalAudioLevelObserver).toHaveBeenCalledWith(100);
  });

  it("starts the observer even when noise cancellation fails", async () => {
    const updateInputSettings = jest.fn(() => {
      return Promise.reject(new Error("Canceled"));
    });
    mockDailyCall = createMockDailyCall(updateInputSettings as jest.Mock);
    const vapi = new Vapi("dummy_token");
    vapi.on("local-volume-level", () => {});
    // EventEmitter rethrows out of emit('error') with no listener registered,
    // which is reported separately from the observer start for that reason.
    vapi.on("error", () => {});

    await vapi.start("dummy_assistant_id");
    await flushRejections();

    expect(mockDailyCall.startLocalAudioLevelObserver).toHaveBeenCalledWith(100);
  });

  it("reports a rejected observer start rather than letting it escape", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    mockDailyCall.startLocalAudioLevelObserver.mockRejectedValue(
      new Error("Unable to load a worklet's module.")
    );
    const vapi = new Vapi("dummy_token");
    vapi.on("local-volume-level", () => {});
    const observerErrors: any[] = [];
    vapi.on("local-audio-level-observer-error", (error) => {
      observerErrors.push(error);
    });

    const call = await vapi.start("dummy_assistant_id");
    await flushRejections();

    // Non-fatal: the call still starts.
    expect(call).not.toBeNull();
    expect(observerErrors[0]?.message).toBe("Unable to load a worklet's module.");
  });

  it("does not start the observer on reconnect() when nothing listens", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");

    await vapi.reconnect(webCall);
    await flushRejections();

    expect(mockDailyCall.startLocalAudioLevelObserver).not.toHaveBeenCalled();
  });

  it("waits for the processor to settle on reconnect() too", async () => {
    const { updateInputSettings, settle } = deferredInputSettings();
    mockDailyCall = createMockDailyCall(updateInputSettings as jest.Mock);
    const vapi = new Vapi("dummy_token");
    vapi.on("local-volume-level", () => {});

    await vapi.reconnect(webCall);
    await flushRejections();

    expect(mockDailyCall.startLocalAudioLevelObserver).not.toHaveBeenCalled();

    settle();
    await flushRejections();

    expect(mockDailyCall.startLocalAudioLevelObserver).toHaveBeenCalledWith(100);
  });
});

describe("Vapi clientSideNoiseCancellationEnabled", () => {
  const webCall = {
    id: "call_test",
    webCallUrl: "https://example.daily.co/test",
  };
  const noiseCancellation = {
    audio: { processor: { type: "noise-cancellation" } },
  };

  afterEach(() => {
    mockDailyCall = null;
  });

  function startCall(vapi: Vapi, options?: { clientSideNoiseCancellationEnabled?: boolean }) {
    return vapi.start(
      "dummy_assistant_id",
      undefined,
      undefined,
      undefined,
      undefined,
      options
    );
  }

  it("turns noise cancellation on by default", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");

    await startCall(vapi);

    expect(mockDailyCall.updateInputSettings).toHaveBeenCalledWith(
      noiseCancellation
    );
  });

  it("skips noise cancellation when start() is told not to", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");
    vapi.on("local-volume-level", () => {});

    const call = await startCall(vapi, { clientSideNoiseCancellationEnabled: false });
    await flushRejections();

    expect(call).not.toBeNull();
    expect(mockDailyCall.updateInputSettings).not.toHaveBeenCalled();
    // Nothing swaps the track, so the observer starts without waiting.
    expect(mockDailyCall.startLocalAudioLevelObserver).toHaveBeenCalledWith(100);
  });

  it("reports no audio processing stage when start() skips it", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");
    const stages: string[] = [];
    vapi.on("call-start-progress", (event) => {
      stages.push(event.stage);
    });

    await startCall(vapi, { clientSideNoiseCancellationEnabled: false });

    expect(stages).not.toContain("audio-processing-setup");
  });

  it("keeps the value from start() on reconnect()", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");
    await startCall(vapi, { clientSideNoiseCancellationEnabled: false });
    await vapi.stop();

    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    await vapi.reconnect(webCall);

    expect(mockDailyCall.updateInputSettings).not.toHaveBeenCalled();
  });

  it("lets reconnect() override the value from start()", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");
    await startCall(vapi, { clientSideNoiseCancellationEnabled: false });
    await vapi.stop();

    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    await vapi.reconnect(webCall, { clientSideNoiseCancellationEnabled: true });

    expect(mockDailyCall.updateInputSettings).toHaveBeenCalledWith(
      noiseCancellation
    );
  });

  it("turns noise cancellation on for reconnect() without a prior start()", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");

    await vapi.reconnect(webCall);

    expect(mockDailyCall.updateInputSettings).toHaveBeenCalledWith(
      noiseCancellation
    );
  });

  it("skips noise cancellation when reconnect() is told not to", async () => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    const vapi = new Vapi("dummy_token");

    await vapi.reconnect(webCall, { clientSideNoiseCancellationEnabled: false });

    expect(mockDailyCall.updateInputSettings).not.toHaveBeenCalled();
  });
});

// The SDK never starts a recording itself: a token (or Vapi's servers) does,
// and a missing token or a failed server-side start becomes recording-error.
describe("Vapi video recording start", () => {
  const createWebCall = client.call.callControllerCreateWebCall as jest.Mock;
  const baseWebCall = {
    id: "call_test",
    webCallUrl: "https://example.daily.co/test",
  };
  const noTokenErrorMsg =
    "Vapi returned no recording token, so the recording was not started. Call startRecording() to try starting it from the client.";

  // Restores the module-level default, which mockReset drops, so a queued
  // mockResolvedValueOnce can't leak into another test.
  function createWebCallReset() {
    createWebCall.mockReset();
    createWebCall.mockResolvedValue({ data: baseWebCall });
  }

  function webCallResolveOnce(transport?: Record<string, unknown>) {
    createWebCall.mockResolvedValueOnce({
      data: {
        ...baseWebCall,
        artifactPlan: { videoRecordingEnabled: true },
        ...(transport ? { transport } : {}),
      },
    });
  }

  // Queued after the SDK's own zero-delay timer, so it runs after it.
  async function flushTimers() {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  // Records the events a recording test asserts on, in emission order.
  function eventsRecord(vapi: Vapi) {
    const order: string[] = [];
    const recordingErrors: any[] = [];
    const messages: any[] = [];
    const setupProgress: any[] = [];
    vapi.on("call-start-success", () => order.push("call-start-success"));
    vapi.on("call-start-failed", () => order.push("call-start-failed"));
    vapi.on("recording-error", (event) => {
      order.push("recording-error");
      recordingErrors.push(event);
    });
    vapi.on("message", (message) => messages.push(message));
    vapi.on("call-start-progress", (event) => {
      if (event.stage === "video-recording-setup") setupProgress.push(event);
    });
    return { order, recordingErrors, messages, setupProgress };
  }

  beforeEach(() => {
    mockDailyCall = createMockDailyCall(jest.fn().mockResolvedValue(undefined));
    createWebCallReset();
  });

  afterEach(() => {
    mockDailyCall = null;
    createWebCallReset();
  });

  it("start() passes videoRecordingStartMode: 'server' to the API", async () => {
    const vapi = new Vapi("dummy_token");

    const call = await vapi.start("dummy_assistant_id", undefined, undefined, undefined, undefined, {
      videoRecordingStartMode: "server",
    });

    expect(call).not.toBeNull();
    expect(createWebCall.mock.calls[0][0]).toMatchObject({
      videoRecordingStartMode: "server",
    });
  });

  // Servers that predate the field reject any value of it, so an unset option
  // must never reach the wire.
  it("start() without the option leaves videoRecordingStartMode out of the serialized body", async () => {
    const vapi = new Vapi("dummy_token");

    await vapi.start("dummy_assistant_id");

    expect(JSON.stringify(createWebCall.mock.calls[0][0])).not.toContain(
      "videoRecordingStartMode"
    );
  });

  it("joins with a client-mode token and starts nothing itself", async () => {
    webCallResolveOnce({ callToken: "tok", videoRecordingStartMode: "client" });
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    const call = await vapi.start("dummy_assistant_id");
    await flushTimers();

    expect(call).not.toBeNull();
    expect(events.order).not.toContain("call-start-failed");
    expect(mockDailyCall.join).toHaveBeenCalledWith(
      expect.objectContaining({ token: "tok" })
    );
    expect(mockDailyCall.startRecording).not.toHaveBeenCalled();
    expect(events.setupProgress).toEqual([
      expect.objectContaining({
        status: "completed",
        metadata: { action: "auto-started-via-meeting-token" },
      }),
    ]);
    expect(events.recordingErrors).toEqual([]);
  });

  it("labels a server-mode token as started by the server", async () => {
    webCallResolveOnce({ callToken: "tok", videoRecordingStartMode: "server" });
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    const call = await vapi.start("dummy_assistant_id", undefined, undefined, undefined, undefined, {
      videoRecordingStartMode: "server",
    });
    await flushTimers();

    expect(call).not.toBeNull();
    expect(events.order).not.toContain("call-start-failed");
    expect(mockDailyCall.startRecording).not.toHaveBeenCalled();
    expect(events.setupProgress).toEqual([
      expect.objectContaining({
        status: "completed",
        metadata: { action: "started-by-server" },
      }),
    ]);
    expect(events.recordingErrors).toEqual([]);
  });

  it("start() with no token starts nothing and reports recording-error after the call started", async () => {
    webCallResolveOnce();
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    const call = await vapi.start("dummy_assistant_id");

    expect(call).not.toBeNull();
    // Not yet: it is reported in a later task.
    expect(events.recordingErrors).toEqual([]);
    const lateListener = jest.fn();
    vapi.on("recording-error", lateListener);

    await flushTimers();

    expect(mockDailyCall.startRecording).not.toHaveBeenCalled();
    expect(events.setupProgress).toEqual([
      expect.objectContaining({
        status: "failed",
        metadata: { action: "no-meeting-token" },
      }),
    ]);
    expect(lateListener).toHaveBeenCalledTimes(1);
    expect(lateListener).toHaveBeenCalledWith({
      action: "recording-error",
      callClientId: "client_test",
      errorMsg: noTokenErrorMsg,
    });
    expect(events.order).toEqual(["call-start-success", "recording-error"]);
  });

  it("reconnect() with no token starts nothing and reports recording-error after the call started", async () => {
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    await vapi.reconnect({
      ...baseWebCall,
      artifactPlan: { videoRecordingEnabled: true },
    });

    expect(events.recordingErrors).toEqual([]);
    const lateListener = jest.fn();
    vapi.on("recording-error", lateListener);

    await flushTimers();

    expect(mockDailyCall.startRecording).not.toHaveBeenCalled();
    expect(events.setupProgress).toEqual([
      expect.objectContaining({
        status: "failed",
        metadata: { action: "no-meeting-token" },
      }),
    ]);
    expect(lateListener).toHaveBeenCalledTimes(1);
    expect(lateListener).toHaveBeenCalledWith({
      action: "recording-error",
      callClientId: "client_test",
      errorMsg: noTokenErrorMsg,
    });
    expect(events.order).toEqual(["call-start-success", "recording-error"]);
  });

  it("retries at the server-resolved resolution when start() gets no token", async () => {
    webCallResolveOnce({ videoRecordingResolution: "1080p" });
    const vapi = new Vapi("dummy_token");
    vapi.on("recording-error", () => vapi.startRecording());

    await vapi.start("dummy_assistant_id");
    await flushTimers();

    expect(mockDailyCall.startRecording).toHaveBeenCalledWith({
      width: 1920,
      height: 1080,
      backgroundColor: "#FF1F2D3D",
      layout: { preset: "default" },
    });
  });

  it("uses an explicit recording resolution instead of the call's preset", async () => {
    webCallResolveOnce({ callToken: "tok", videoRecordingResolution: "1080p" });
    const vapi = new Vapi("dummy_token");

    await vapi.start("dummy_assistant_id");
    vapi.startRecording({ resolution: "720p" });

    expect(mockDailyCall.startRecording).toHaveBeenCalledWith({
      width: 1280,
      height: 720,
      backgroundColor: "#FF1F2D3D",
      layout: { preset: "default" },
    });
  });

  it("retries at the server-resolved resolution when a server start fails during reconnect()", async () => {
    startFailedDeliverDuringJoin();
    const vapi = new Vapi("dummy_token");
    vapi.on("recording-error", () => vapi.startRecording());

    await vapi.reconnect({
      ...baseWebCall,
      artifactPlan: { videoRecordingEnabled: true },
      transport: {
        callToken: "tok",
        videoRecordingStartMode: "server",
        videoRecordingResolution: "1080p",
      },
    });

    expect(mockDailyCall.startRecording).toHaveBeenCalledWith({
      width: 1920,
      height: 1080,
      backgroundColor: "#FF1F2D3D",
      layout: { preset: "default" },
    });
  });

  it("reconnect() labels a server-mode token as started by the server", async () => {
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    await vapi.reconnect({
      ...baseWebCall,
      artifactPlan: { videoRecordingEnabled: true },
      transport: { callToken: "tok", videoRecordingStartMode: "server" },
    });
    await flushTimers();

    expect(events.order).not.toContain("call-start-failed");
    expect(mockDailyCall.join).toHaveBeenCalledWith(
      expect.objectContaining({ token: "tok" })
    );
    expect(mockDailyCall.startRecording).not.toHaveBeenCalled();
    expect(events.setupProgress).toEqual([
      expect.objectContaining({
        status: "completed",
        metadata: { action: "started-by-server" },
      }),
    ]);
    expect(events.recordingErrors).toEqual([]);
  });

  it("does not report the missing token for a call stopped before the report ran", async () => {
    webCallResolveOnce();
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    const call = await vapi.start("dummy_assistant_id");
    await vapi.stop();
    await flushTimers();

    expect(call).not.toBeNull();
    expect(events.recordingErrors).toEqual([]);
  });

  it("keeps a throwing recording-error listener from affecting the call", async () => {
    webCallResolveOnce();
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);
    vapi.on("recording-error", () => {
      throw new Error("listener failed");
    });

    try {
      const call = await vapi.start("dummy_assistant_id");
      await flushTimers();

      expect(call).not.toBeNull();
      expect(events.order).not.toContain("call-start-failed");
      expect(consoleError).toHaveBeenCalledWith(
        "[vapi] recording-error event listener threw",
        expect.any(Error)
      );
    } finally {
      consoleError.mockRestore();
    }
  });

  it("reports nothing and starts nothing when video recording is off", async () => {
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    const call = await vapi.start("dummy_assistant_id");
    await flushTimers();

    expect(call).not.toBeNull();
    expect(events.order).not.toContain("call-start-failed");
    expect(mockDailyCall.startRecording).not.toHaveBeenCalled();
    expect(events.setupProgress).toEqual([
      expect.objectContaining({
        status: "completed",
        metadata: { action: "skipped-not-enabled" },
      }),
    ]);
    expect(events.recordingErrors).toEqual([]);
  });

  it("re-emits a video-recording.start-failed app message as recording-error, not message", async () => {
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);
    await vapi.start("dummy_assistant_id");

    mockDailyCall.handlers["app-message"]({
      data: '{"type":"video-recording.start-failed","outcome":"failed","error":"boom"}',
    });

    expect(events.recordingErrors).toEqual([
      {
        action: "recording-error",
        callClientId: "client_test",
        errorMsg: "Vapi couldn't start the recording (failed): boom",
      },
    ]);
    expect(events.messages).toEqual([]);
  });

  // Vapi starts a server-mode recording when it sees the user join, so the
  // failure can arrive before join() resolves. Like Daily, the mock delivers
  // it only to a listener that is already registered.
  function startFailedDeliverDuringJoin() {
    mockDailyCall.join.mockImplementationOnce(async () => {
      mockDailyCall.handlers["app-message"]?.({
        data: '{"type":"video-recording.start-failed","outcome":"not-hosting","error":"boom"}',
      });
    });
  }

  const startFailedDuringJoinError = {
    action: "recording-error",
    callClientId: "client_test",
    errorMsg: "Vapi couldn't start the recording (not-hosting): boom",
  };

  it("start() reports a start-failed message that arrives during join", async () => {
    webCallResolveOnce({ callToken: "tok", videoRecordingStartMode: "server" });
    startFailedDeliverDuringJoin();
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    const call = await vapi.start("dummy_assistant_id", undefined, undefined, undefined, undefined, {
      videoRecordingStartMode: "server",
    });

    expect(call).not.toBeNull();
    expect(events.recordingErrors).toEqual([startFailedDuringJoinError]);
    expect(events.order).toEqual(["recording-error", "call-start-success"]);
    expect(events.messages).toEqual([]);
  });

  it("reconnect() reports a start-failed message that arrives during join", async () => {
    startFailedDeliverDuringJoin();
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);

    await vapi.reconnect({
      ...baseWebCall,
      artifactPlan: { videoRecordingEnabled: true },
      transport: { callToken: "tok", videoRecordingStartMode: "server" },
    });

    expect(events.recordingErrors).toEqual([startFailedDuringJoinError]);
    expect(events.order).toEqual(["recording-error", "call-start-success"]);
    expect(events.messages).toEqual([]);
  });

  it("falls back to 'unknown' for a start-failed message without outcome or error", async () => {
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);
    await vapi.start("dummy_assistant_id");

    mockDailyCall.handlers["app-message"]({
      data: '{"type":"video-recording.start-failed"}',
    });

    expect(events.recordingErrors.map((event) => event.errorMsg)).toEqual([
      "Vapi couldn't start the recording (unknown): unknown",
    ]);
    expect(events.messages).toEqual([]);
  });

  it("still emits other app messages as message", async () => {
    const vapi = new Vapi("dummy_token");
    const events = eventsRecord(vapi);
    await vapi.start("dummy_assistant_id");

    mockDailyCall.handlers["app-message"]({
      data: '{"type":"status-update","status":"in-progress"}',
    });

    expect(events.messages).toEqual([
      { type: "status-update", status: "in-progress" },
    ]);
    expect(events.recordingErrors).toEqual([]);
  });
});
