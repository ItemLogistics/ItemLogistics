// Certificate and account files as the .NET releases wrote them (AcmeFiles.SaveCertificate and SaveAccount, with a throwaway
// authority and keys of Certes), for the tests of hosting/acme/files.ts: made once, valid until 2086, for stock.example.lan.
export const DOTNET_PASSWORD = 'Test-Only-pässword-1!';
/** The directory the account belongs to, and the thumbprint Certes gave its key. */
export const DOTNET_DIRECTORY = 'https://ca.example.test:14000/dir';
export const DOTNET_THUMBPRINT = 'BBInComej7L51R8id1A2L5QmGzqVe0j2FmXlbgocZuc';

const pfx = (...lines: string[]): Buffer => Buffer.from(lines.join(''), 'base64');

/** By the name of the file in certs/ */
export const DOTNET_CERTIFICATES = {
    /** With DOTNET_PASSWORD and the certificate of the issuer */
    locked: { name: '2156036DEA01494928753138FE4B3817B064134E.pfx', content: pfx(
        'MIIEuwIBAzCCBHcGCSqGSIb3DQEHAaCCBGgEggRkMIIEYDCCA18GCSqGSIb3DQEHBqCCA1AwggNMAgEAMIIDRQYJKoZIhvcNAQcBMCQGCiqGSIb3DQEMAQMwFgQQpj55DeUl3Xty5NYv',
        'sh0j/AICB9CAggMQMJCSHaHnT2dwIeLCxessxMtgvGrGCeWlivLMWrzPxLKRdP8V9B9SpiJbJSU1/uXyQwPJIB/lSVJXKY7jCfypRChn0TGht/uY5++hwOTdIUyU1lE6Xm/pmI7BRDF+',
        'T/pdS5powHKSqleKR2Betku3QqF/trMLUeL8MVrUAW7zVk239DiXNUrmvIfhekacTXKRANFxB/lzR3F9gaI5ERU/XB8V0Pj5gtIty8CLCppywfs11ipceKi2vtEzUN7sbSkyxOFz79t3',
        'tv5pPthb0NMtx4dh3wxw0ubkV+78s62PjX7ykK1TbMsGpkEWO4KrYBQr/IIfdPvMePtNlLxLf4fgP49LgWlWyJ8z/oX/e80m56h8nciXLncuCKsG+tIxze11JtpiEb0AnQnmc7u4QhBH',
        'jU8S8fdzkdO09DUjyy4wQaBfvhwKXl4glMVDlKh/0N7G3W8Xn/bzJIBTGBn2f115Db7qEVT+3Iho5Wdc7VoZpfs0u/LDMbO/oHyI3tlWLFiEQmfB1Uyu00/RGb7E7FTA3dSDF4vGDdKh',
        'hJ16wcAOhUz45xkvRIKBvLMq/SYrteIcv7GD90M4oE4HStY2Ugxrq7D/O4MlhKDO9jJk1xaqcbuJngJ1P0A7bVaqlJ+ATitwdXcAonPNuYNB3pybJFZBcz8PJYlomvqzMOaSOAU/OAC9',
        'gf1VJT+01iKiLoJmC7docDf3FH75239Bhfmdoy6zkQ81B217y+ty8JNw96N7V21wJxu8SYPMoL2G7yra1H6zp1O410WDV6WiqfCnfIiCwasTLpc8s478vIJ7oIq/T02g7fViM3+2+5Vn',
        '/5guI9h//UnZhBg6txzF1whMjtrzWNI69UJt4aAi387NQy7muek8esok0v48Fh67QM1QFiYclzpPxtRpuA5gqFsIrYpOpzJQh6/f/V9Ni2dEZQ2RFQ1NBpPf9fBzt4ZRR/fFVKDK6a9+',
        'SqeZ/NgBkFeHqsyV/SfR1Glv8mYBAZmdyd3JVceVNK5m+3h3fATpnS/c0qgHUNkUdhhYVma55OjCIwJ8XjCB+gYJKoZIhvcNAQcBoIHsBIHpMIHmMIHjBgsqhkiG9w0BDAoBAqCBvDCB',
        'uTAkBgoqhkiG9w0BDAEDMBYEEF1BxN1GTYWRxHNDffmyQDcCAgfQBIGQcjqc/D2xQz0d8Yih4fNgI0nVEQ/g1Y34t06i6t4Il81nNCB+MI3t9Y9GjlOPJmIihfbhCGRbxSD7AbmzAX3e',
        'HPJS75oboK17ogzvVdGzO9R1m0jw0sQhDZzmxfYU3XwIagUwcK8KE5uGoMYXwju5MbRdn190JtaGXaDeVUClG5iEAshTrHxPO0qzsEbrX7zMMRUwEwYJKoZIhvcNAQkVMQYEBAEAAAAw',
        'OzAfMAcGBSsOAwIaBBS+csN0r6GT2sk57djtpkfkXfEiNAQUB1v44ZSAFSCmg+XQ/wfFOYcXJaICAgfQ',
    ) },
    /** Without a password */
    open: { name: '7BB33DE50181827405C0470F2215CB70FC278960.pfx', content: pfx(
        'MIIEuwIBAzCCBHcGCSqGSIb3DQEHAaCCBGgEggRkMIIEYDCCA18GCSqGSIb3DQEHBqCCA1AwggNMAgEAMIIDRQYJKoZIhvcNAQcBMCQGCiqGSIb3DQEMAQMwFgQQ92NjZgeVsSqGakJO',
        'UsBFoAICB9CAggMQPraAz+UhypAzTEez1m21JWG0ny1n+jN0EcJJKKTFQe06/0t795tOOZTB0sQJD/aokHj+mCgrIdWaH5Se5vxwboxbd02RiWPiOZyayaywx/jBjX8ji5cUnds72YEy',
        'zzsMvBn1/gTW5z0sQsj1qnuYWbstP8Uyawe9GhWW0nJJV43sOGpFsjUGiC1DCirBlMexanwfwlZKhHTLP/LfNLBI92PAMdfl6bVwm5sqgLUnUNN7x3MRR61csEtn9WRnsbpwl9qtFT/1',
        'iYBtc388q+uIz23H8S3arsfYyAlUo/kwgeA/LZTPBCocLQOPdoIX7mNeVk0dLn1y15f5339cVPhtxcburKv1OAftIlbTjzw13L7Zx2UcaHT/wK+H3oa+bDTLios1ww3mwbnfZFw9W3DN',
        'A0zuLAkbIzvkwS2iPay1WlKvkt7GSyX2m4+z3TW6Pl+h/YcnfoOQSFFk/kBRjl/oVY7mL0TgSS8AvzjmtUJ1du0X3PNfBPp2XGa/9EVa9DWt3aMxhWez8xYOzKdS38lvdBG3J6WR+ZyH',
        'ENgz0WoZs9tzWSB9fXHHJxyn3ftyaTfW3iNG/zwQsH9qdRLC3wa6MS5Fu9O4f3V/oSsgeb1Geaou9LQc9iTZmtK/YuNkpaSNedyJ7FRuTlg5CcUgWFyydj6Uoc7skT3c+rK1JahranhY',
        'gN/hKc/qQiiNdRh0hhQem+UUAXT1PV0cVvtUTmKgU0eZD5ZRdRcL8W4j8IBWTUheHb9DIOkoYzRKPhibS5d/d1PhipUHxQobBhbcdeVdyjCbOljMkJbuU4n8vcdvNQvV0uFfTM8kDA07',
        'MhMZUxhtYMKOTE7gdYDJc+89NZZdN4R20um9ruzetkH2vvGUIOcdHJALp+IkNojrG76SdXVu+noNA3w6YuM9ot76FiCHoGstvsXJ0XF1rWIvpSvMYVKYak4E+lHisdREKD+uRHip86ko',
        'yEQzvWG2sVS1Jxa99GNUkC8fXAUYw+ZmWjHkZQjxS0hlut3ZyHf4HpptISlxSCTMTA//wWahKlHkwYkhNzCB+gYJKoZIhvcNAQcBoIHsBIHpMIHmMIHjBgsqhkiG9w0BDAoBAqCBvDCB',
        'uTAkBgoqhkiG9w0BDAEDMBYEELmISqKFYwEVAwvQMnRsrXICAgfQBIGQUqqJyTrm63JxvkdCniVXqmrhyUfEzozPGylMrSzY/8AJFAdInRIqCNNh1JttXH92xwNGvMszJDvKGAJHkAQt',
        'B8fG5XkzUOFpez++/o+aDLfazaZuJ69A7pM7zzvKhZF06omGHkr3+ZkRLJmx3CevJsMys55YBjdxEGA9aRobSiK0iY8aJm7gr1I+nAZcWWBXMRUwEwYJKoZIhvcNAQkVMQYEBAEAAAAw',
        'OzAfMAcGBSsOAwIaBBQo54wV0R6JG5KycAvHnQMXZwM2OQQUe0/6gbRDTMS7vNy5bObE7LUic2MCAgfQ',
    ) },
    /** Without a password and without the issuer, as the first releases */
    leafOnly: { name: '4F7469DFF657B131F4F847FA13A02ADC6C860EC3.pfx', content: pfx(
        'MIIDQwIBAzCCAv8GCSqGSIb3DQEHAaCCAvAEggLsMIIC6DCCAecGCSqGSIb3DQEHBqCCAdgwggHUAgEAMIIBzQYJKoZIhvcNAQcBMCQGCiqGSIb3DQEMAQMwFgQQWcGDZei6Bw9QdUri',
        'DmI1WQICB9CAggGYih4/g0dY1hlJjqfSqZjF7TcCaqHAZjuYDYTe7qQXRVrUOTpxMucwwndd/tjY+W1RzTpDLOpR54BN8UB3iP+VcteZqNMJXjDtb/rzaw+Jh5Pbt1IHNNq9cqUC85pO',
        'gMfusoIDlCaQfq3tin9K9q60hlxgg6Ng2hZSGUuIcX7fspkp59D6lz+gXn08CXqL9FA0yBHMaTPi/jg5fpUbSV1BDj3HTvtfbj/3Gv2by/tDgGU4wv9wYqEkCA2pGK58aTn0WMqbBUyj',
        'AHq3sRfYvR3DCqiQ25qun+i7xaYxNXocBlN0v8LJNWe4+ZI8S4cf8kxfjsAVuInwHJ/vuDB3TkqRoqpInU7Xg6fzHX8SBg+SHzvF/FxloUUk0E5xdWFQ45OByS5cA2E2XXPy5Ifq2YZc',
        'maKUuCqd0ZscZyUuz0P9aIqXTBfuBAa6ffb6aYB4Y1MZdyJphFCwBpYNzmm58BeS7cYoJnECdju8gf4MaGsmsDkr3OdxVEOLpB8ynOzayORLsGJdGuO0fIdVMubQeiMFOkA/QX4y+ZvL',
        'MIH6BgkqhkiG9w0BBwGggewEgekwgeYwgeMGCyqGSIb3DQEMCgECoIG8MIG5MCQGCiqGSIb3DQEMAQMwFgQQ6e/aa97Z1Ekh/HBnxzclmgICB9AEgZCrEmJYYR12d8ZlBLbz+YxPorky',
        'nsckJcu5iaQ/PvxcwG1imaBZ1HhM5ZrSZig6UVFCJloQmtW2VhICT38q0KSID2ztsZQa1wVyrmK0Q1cAhVRi+ZE3kL5y01EGbObzcWgmhGInuzKlq+hJTAoJnbgeZqSGxqokENzyfY+S',
        'A/SRbpheOCgFz6/UjLQ0MUyFzDkxFTATBgkqhkiG9w0BCRUxBgQEAQAAADA7MB8wBwYFKw4DAhoEFOvgEFDNtlAxvh7UZlYeCpeyLDkEBBQtmmR5BzKMbVa0FKYF9RwJU/kL1QICB9A=',
    ) },
} as const;

export const DOTNET_ACCOUNT = '{"id":987654321,"emailAddresses":["admin@example.test"],"privateKey":"MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQglZokGwz5LshcJVH3LX2SZQ9p9RJS1izWcPoHEnxG67GgCgYIKoZIzj0DAQehRANCAARkmLZ/zA55I8GdZE2gkBzo/o7RhxexWM3X9MPhvGG8dHZXq6QG3M/36JAbbYLSvn+see+2pelwC3zEhpiNGCjb"}';
