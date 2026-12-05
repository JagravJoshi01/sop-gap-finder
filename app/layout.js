import "./globals.css";
import Nav from "./components/Nav";

export const metadata = {
  title: "SOP Gap Finder",
  description: "Keeps ops SOPs current from how cases are actually solved. Demo with fictional mock data.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <div className="banner">Demo app. All data is fictional mock data, not real company data.</div>
        <header className="topbar">
          <span className="brand">SOP Gap Finder</span>
          <Nav />
        </header>
        <main className="page">{children}</main>
      </body>
    </html>
  );
}
