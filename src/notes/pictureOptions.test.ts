import { describe, expect, it } from "vitest"
import { viewFrame, viewStyle, type PictureDefaults } from "./pictureOptions"

const d: PictureDefaults = { shape: "16:9", fit: "cover", maxHeight: 420, cardWidth: 260 }
const frame = { x: 1, y: 2, zoom: 1.5, rotate: 0 }

describe("picture views", () => {
  it("follow the card, and the card follows the defaults, until a view has its own", () => {
    expect(viewStyle({}, "injected", d)).toEqual({ shape: "16:9", fit: "cover" })
    expect(viewStyle({ pictureShape: "1:1" }, "open", d)).toEqual({ shape: "1:1", fit: "cover" })
    expect(viewStyle({ pictureShape: "1:1" }, "injected", d)).toEqual({ shape: "1:1", fit: "cover" })
    expect(viewStyle({ pictureShape: "1:1", pictureFitInjected: "contain" }, "injected", d)).toEqual({ shape: "1:1", fit: "contain" })
    expect(viewStyle({ pictureShapeInjected: "21:9" }, "card", d)).toEqual({ shape: "16:9", fit: "cover" })
  })
  it("places a picture with the view's own frame, else the card's", () => {
    expect(viewFrame({ frame }, "injected")).toBe(frame)
    expect(viewFrame({ frame, frameInjected: { ...frame, zoom: 2 } }, "injected")?.zoom).toBe(2)
    expect(viewFrame({ frame, frameInjected: { ...frame, zoom: 2 } }, "open")).toBe(frame)
  })
})
