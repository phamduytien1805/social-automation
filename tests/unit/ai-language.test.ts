import { describe, expect, it } from "vitest";
import { detectLanguage, resolveOutputLanguage } from "@/lib/ai/language";

describe("detectLanguage", () => {
  it("detects Vietnamese from diacritics", () => {
    expect(detectLanguage("Quán cà phê mới khai trương, mời bạn ghé chơi!")).toBe("vi");
    expect(detectLanguage("Đà Lạt mùa này đẹp lắm")).toBe("vi");
    expect(detectLanguage("Cảm ơn")).toBe("vi");
  });
  it("handles decomposed (NFD) Vietnamese", () => {
    expect(detectLanguage("Quán cà phê mới khai trương".normalize("NFD"))).toBe("vi");
  });
  it("detects clearly English text that is long enough", () => {
    expect(detectLanguage("Our new cafe opens this Friday, come and join us for a free coffee!")).toBe("en");
  });
  it("returns null for short or ambiguous text", () => {
    expect(detectLanguage("")).toBeNull();
    expect(detectLanguage("Hello!")).toBeNull();
    expect(detectLanguage("New cafe")).toBeNull();
    expect(detectLanguage("Café mới")).toBeNull();
    expect(detectLanguage("😀😀 🎉")).toBeNull();
  });
  it("returns null for Vietnamese written without diacritics (cannot tell from other Latin text)", () => {
    expect(detectLanguage("Hom nay troi dep qua, moi ban ghe quan cafe cua chung toi nhe")).toBeNull();
  });
  it("returns null for other scripts", () => {
    expect(detectLanguage("今日はとても良い天気です。新しいカフェがオープンしました。みなさんぜひ来てください")).toBeNull();
  });
  it("ignores URLs and mentions", () => {
    expect(detectLanguage("Visit https://quán-cà-phê.vn/đặt-bàn and @quán_cà_phê")).toBeNull();
    expect(detectLanguage("Our new cafe opens this Friday, come and join us! https://example.com/đà-lạt @đàlạt")).toBe("en");
  });
  it("is not fooled by a Vietnamese hashtag inside an English caption", () => {
    expect(detectLanguage("Our new cafe opens this Friday, come and join us for a free coffee! #đàlạt #quánxinh")).toBe("en");
  });
  it("uses hashtags only when the rest says nothing", () => {
    expect(detectLanguage("#đàlạt #quánxinh")).toBe("vi");
    expect(detectLanguage("#dulichdalat #cafe")).toBeNull();
  });
  it("handles mixed text and emoji", () => {
    expect(detectLanguage("Cuối tuần này ghé check-in nhé ☕️🎉 #cafe #weekend")).toBe("vi");
    expect(detectLanguage("Free wifi và cà phê ngon tuyệt vời 😍")).toBe("vi");
  });
});

describe("resolveOutputLanguage", () => {
  it("explicit setting wins", () => {
    expect(resolveOutputLanguage("vi", "Our new cafe opens this Friday, come and join us!")).toBe("vi");
    expect(resolveOutputLanguage("en", "Quán cà phê mới khai trương")).toBe("en");
  });
  it("auto follows the text, falling back to Vietnamese", () => {
    expect(resolveOutputLanguage("auto", "Quán cà phê mới khai trương")).toBe("vi");
    expect(resolveOutputLanguage("auto", "Our new cafe opens this Friday, come and join us for a free coffee!")).toBe("en");
    expect(resolveOutputLanguage("auto", "Hello")).toBe("vi");
    expect(resolveOutputLanguage(undefined, "")).toBe("vi");
  });
});
