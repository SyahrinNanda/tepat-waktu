/**
 * Links in announcement text become clickable, safely.
 * Run: npx tsx scripts/test-linkified-text.tsx
 */
import { renderToStaticMarkup } from "react-dom/server";
import { LinkifiedText } from "@/components/linkified-text";

let passed = 0, failed = 0;
function check(ok: boolean, name: string, detail = "") { if (ok) passed++; else failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  -- ${detail}` : ""}`); }
const html = (text: string) => renderToStaticMarkup(<LinkifiedText text={text}/>);

let out = html("Daftar di https://forms.example.com/daftar?id=7&x=1 sebelum Jumat.");
check(out.includes(`href="https://forms.example.com/daftar?id=7&amp;x=1"`) && out.includes(`target="_blank"`) && out.includes(`rel="noopener noreferrer nofollow"`), "Link https bisa diklik dan dibuka di tab baru", out);
out = html("Info lengkap: www.tepatwaktu.id.");
check(out.includes(`href="https://www.tepatwaktu.id"`) && out.includes(`>www.tepatwaktu.id</a>.`), "Alamat www. jadi link https, titik di akhir kalimat tidak ikut", out);
out = html("Lihat (http://contoh.id/a), lalu isi.");
check(out.includes(`href="http://contoh.id/a"`) && out.includes(`</a>),`), "Tanda kurung dan koma penutup tidak ikut ke link", out);
out = html("javascript:alert(1) dan <script>alert(2)</script>");
check(!out.includes("<a") && !out.includes("<script>") && out.includes("&lt;script&gt;"), "Teks berbahaya tidak menjadi link dan tidak dijalankan", out);
out = html("Baris satu\nBaris dua https://a.id");
check(out.includes("pre-wrap") && out.includes("Baris satu\nBaris dua"), "Baris baru tetap dipertahankan", out);
out = html("Tanpa link sama sekali");
check(!out.includes("<a") && out.includes("Tanpa link sama sekali"), "Teks tanpa link tetap utuh");
console.log(`\nSummary: ${passed} passed, ${failed} failed, ${passed + failed} total`);
process.exit(failed ? 1 : 0);
