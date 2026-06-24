export const LocalStorage = {
  getItem: jest.fn(async (_key: string): Promise<string | undefined> => undefined),
  setItem: jest.fn(async (_key: string, _value: string): Promise<void> => undefined),
  removeItem: jest.fn(async (_key: string): Promise<void> => undefined),
};

export const Icon = {
  Globe: "Globe",
  Gear: "Gear",
  Link: "Link",
  Clipboard: "Clipboard",
  ArrowClockwise: "ArrowClockwise",
  Binoculars: "Binoculars",
  Lock: "Lock",
  Person: "Person",
  Cloud: "Cloud",
  Bug: "Bug",
  Bell: "Bell",
};

export const Toast = {
  Style: {
    Success: "success",
    Failure: "failure",
  },
};

export const showToast = jest.fn(async () => undefined);
export const open = jest.fn(async () => undefined);
export const Clipboard = {
  copy: jest.fn(async () => undefined),
};
export const getPreferenceValues = jest.fn(() => ({}));

export function Action(_props: Record<string, unknown>): null {
  return null;
}

export function ActionPanel(_props: Record<string, unknown>): null {
  return null;
}

export function List(_props: Record<string, unknown>): null {
  return null;
}
