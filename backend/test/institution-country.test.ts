import { describe, expect, it } from "vitest";
import { assertCountryChange, countryCodeForDefaults } from "../src/common/institution-country.js";

describe("institution country admission", () => {
  it("accepts exactly the country and territory codes offered by the app", async () => {
    const catalogue = new URL("../../packages/contracts/src/institution-geography.ts", import.meta.url);
    const { institutionCountryCodes } = await import(catalogue.href) as { institutionCountryCodes: string[] };
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const codes = [...alphabet].flatMap(first => [...alphabet].map(second => first + second));
    expect(codes.filter(countryCodeForDefaults)).toEqual([...institutionCountryCodes].sort());
  });

  it("keeps one record's unchanged historical value without using it for a default", () => {
    expect(() => assertCountryChange("ZZ", "ZZ")).not.toThrow();
    expect(() => assertCountryChange(null, "ZZ")).not.toThrow();
    expect(() => assertCountryChange(undefined, "ZZ")).not.toThrow();
    expect(() => assertCountryChange("NZ", "ZZ")).not.toThrow();
    expect(() => assertCountryChange("ZZ", null)).toThrow("Choose a country or territory");
    expect(() => assertCountryChange("ZZ", "AU")).toThrow("Choose a country or territory");
    expect(countryCodeForDefaults("ZZ")).toBeNull();
  });
});
