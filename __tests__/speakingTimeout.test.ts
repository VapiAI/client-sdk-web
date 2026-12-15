import Vapi from "../vapi";

const mockGetUserMedia = jest.fn();
beforeEach(() => {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent: "test", mediaDevices: { getUserMedia: mockGetUserMedia } },
  });
  const track = { readyState: "live", stop: jest.fn() };
  mockGetUserMedia.mockReset().mockResolvedValue({
    getAudioTracks: () => [track],
    getTracks: () => [track],
  });
});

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

function createMockDailyCall() {
  const handlers: Record<string, (event: any) => void> = {};
  return {
    handlers,
    callClientId: "client_test",
    updateInputSettings: jest.fn().mockResolvedValue(undefined),
    on: jest.fn((event: string, handler: (event: any) => void) => {
      handlers[event] = handler;
    }),
    once: jest.fn(),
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

async function startCall(vapi: Vapi) {
  mockDailyCall = createMockDailyCall();
  const call = mockDailyCall;
  await vapi.start("dummy_assistant_id");
  return call;
}

function assistantSpeaks(call: any) {
  call.handlers["remote-participants-audio-level"]({
    participantsAudioLevel: { assistant: 0.5 },
  });
}

describe("Vapi speaking timeout", () => {
  let vapi: Vapi;
  let events: string[];

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick"] });
    vapi = new Vapi("dummy_token");
    events = [];
    vapi.on("speech-start", () => events.push("speech-start"));
    vapi.on("speech-end", () => events.push("speech-end"));
  });

  afterEach(() => {
    jest.useRealTimers();
    mockDailyCall = null;
  });

  it("emits speech-start immediately and speech-end after 1s of silence", async () => {
    const call = await startCall(vapi);

    assistantSpeaks(call);
    expect(events).toEqual(["speech-start"]);

    jest.advanceTimersByTime(999);
    expect(events).toEqual(["speech-start"]);

    jest.advanceTimersByTime(1);
    expect(events).toEqual(["speech-start", "speech-end"]);
  });

  it("does not emit speech-end after stop()", async () => {
    const call = await startCall(vapi);
    assistantSpeaks(call);

    await vapi.stop();
    jest.advanceTimersByTime(1500);

    expect(events).toEqual(["speech-start"]);
  });

  it("does not emit speech-end after cleanup()", async () => {
    const call = await startCall(vapi);
    assistantSpeaks(call);

    await (vapi as any).cleanup();
    jest.advanceTimersByTime(1500);

    expect(events).toEqual(["speech-start"]);
  });

  it("does not deliver the previous call's speech-end to the next call", async () => {
    const first = await startCall(vapi);
    assistantSpeaks(first);
    await vapi.stop();

    jest.advanceTimersByTime(500);
    const second = await startCall(vapi);
    assistantSpeaks(second);
    expect(events).toEqual(["speech-start", "speech-start"]);

    // The first call's timer would have fired here.
    jest.advanceTimersByTime(500);
    expect(events).toEqual(["speech-start", "speech-start"]);

    jest.advanceTimersByTime(500);
    expect(events).toEqual(["speech-start", "speech-start", "speech-end"]);
  });
});
