export const COUNTRY_CODES = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');
const countries = new Set(COUNTRY_CODES);
const regionNames = new Intl.DisplayNames(['zh-Hant'], { type: 'region' });
export const validCountry = code => code === '' || countries.has(code);
export function googleAvatar(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /^[a-z0-9.-]+\.(googleusercontent|ggpht)\.com$/i.test(url.hostname) ? url.href : '';
  } catch { return ''; }
}
export function countryLabel(code) {
  if (!countries.has(code)) return '';
  const flag = [...code].map(char => String.fromCodePoint(127397 + char.charCodeAt(0))).join('');
  return `${flag} ${regionNames.of(code)}`;
}
export function leaderboardEntry(user, credits, country = '') {
  const name = String(user?.displayName || '').trim().slice(0, 40);
  return { name: name && !name.includes('@') ? name : '玩家', credits, country: validCountry(country) ? country : '', photoURL: googleAvatar(user?.photoURL) };
}
export function rankLeaderboard(entries) {
  let rank = 0;
  return Object.entries(entries || {}).filter(([, value]) => value && Number.isSafeInteger(value.credits) && value.credits >= 0)
    .map(([uid, value]) => ({ uid, ...value }))
    .sort((a, b) => b.credits - a.credits || (a.uid < b.uid ? 1 : a.uid > b.uid ? -1 : 0))
    .slice(0, 100).map((entry, index, sorted) => {
      if (index === 0 || entry.credits !== sorted[index - 1].credits) rank = index + 1;
      return { ...entry, rank };
    });
}
