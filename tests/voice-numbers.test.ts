import { describe, expect, it } from "vitest";
import { normalizeVoiceNumbers } from "../src/kernel";

describe("voice closure number normalization (first version: keep/chinese)", () => {
  it("converts explicit Arabic integers and four-digit years to ordinary Chinese numerals", () => {
    expect(normalizeVoiceNumbers("第12章有105页，1005人参加，共12300元。", "chinese"))
      .toBe("第十二章有一百零五页，一千零五人参加，共一万二千三百元。");
    expect(normalizeVoiceNumbers("2025年发生，2026年结束。", "chinese")).toBe("二零二五年发生，二零二六年结束。");
    expect(normalizeVoiceNumbers("10001与100001", "chinese")).toBe("一万零一与十万零一");
    expect(normalizeVoiceNumbers("0、10、11、20、101、110、111", "chinese")).toBe("零、十、十一、二十、一百零一、一百一十、一百一十一");
  });
  it("handles decimals, negatives and percent with lower-case ordinary readings", () => {
    expect(normalizeVoiceNumbers("3.14、0.05、-2、-3.5、30%、3.5%", "chinese"))
      .toBe("三点一四、零点零五、负二、负三点五、百分之三十、百分之三点五");
  });
  it("keep is byte-for-byte unchanged", () => {
    expect(normalizeVoiceNumbers("第12章 3.14 30%", "keep")).toBe("第12章 3.14 30%");
  });
  it("leaves technical, numeric-separator, ambiguous and code-like tokens unchanged", () => {
    for (const raw of ["GPT-4", "v3.0", "3-5", "1,000", "001", "3.14.159", "13800138000", "电话1234567", "30:15", "2/3", "+3"]) {
      expect(normalizeVoiceNumbers(raw, "chinese")).toBe(raw);
    }
  });
  it("never rewrites valid R/C/M directive arguments", () => {
    expect(normalizeVoiceNumbers("￥M@100元@和100元与￥R@100@及30%", "chinese"))
      .toBe("￥M@100元@和一百元与￥R@100@及百分之三十");
  });
});
