# Grail Society — Thrift & Streetwear E-Commerce Platform

Grail Society is a modern, high-performance e-commerce web application specializing in curated vintage clothing, thrift pieces, and streetwear statements. Built with Next.js App Router, Supabase, Cloudflare R2 object storage, and Tailwind CSS.

---

## Tech Stack

- **Framework**: [Next.js](https://nextjs.org) (App Router, Server Actions, API Routes)
- **Database & Realtime**: [Supabase](https://supabase.com) (PostgreSQL, Realtime database synchronization)
- **Storage**: Cloudflare R2 (S3-compatible object storage for product imagery)
- **Styling**: [Tailwind CSS](https://tailwindcss.com) v4
- **Icons**: [Lucide React](https://lucide.dev)

---

## Features

### Storefront
- **Curated Collections**: Browse specialized categories including T-shirts and Polos, Hoodies, Sweaters and Long Sleeves, Jackets, Shorts, Pants, Bags, Accessories, and Shoes.
- **New Arrivals Showcase**: Feature new item batches with hover alternate image previews.
- **Detailed Product Views**: High-resolution image galleries, tag sizes, condition grading, issue disclosures, model reference stats, and precise garment measurements (length, width, waist, leg opening).
- **Announcement Bar & Seasonal Effects**: Dynamic scrolling announcement headers and seasonal visual effects.

### Admin Dashboard
- **Admin Authentication**: Custom application-level admin authentication (`AdminAuthContext`) backed by Supabase with lockout protection and credential hashing.
- **Inventory Management**: Complete CRUD operations to add, edit, delete, draft, and publish items.
- **Batch & Bulk Actions**:
  - Bulk publish and set items to draft.
  - Bulk delete items.
  - Bulk update New Arrival status (On/Off).
  - Bulk update inventory availability (Mark as Sold Out / Mark as Available).
- **Storefront Display Ordering**: Manual drag-and-drop or position-based reordering (`ListOrdered`) to control item display sequence on the live storefront.
- **Team & Banner Management**: Admin account management (Owner/Admin roles) and announcement banner controls.

---

## Project Structure

```text
grailSociety/
├── public/                 # Static brand logos and category fallback images
├── src/
│   ├── app/                # Next.js App Router pages and API routes
│   │   ├── admin/          # Admin dashboard and login pages
│   │   ├── api/            # API endpoints (e.g., Cloudflare R2 upload/delete)
│   │   ├── collections/    # Collection listing and dynamic [slug] pages
│   │   ├── new-arrivals/   # New arrivals dedicated page
│   │   ├── products/       # Product detail [id] pages
│   │   └── shop/           # Shop catalog page
│   ├── components/         # Reusable storefront and effect components
│   ├── context/            # React Context providers (AdminAuth, Announcement, Product)
│   └── lib/                # Utility helpers (Supabase client, R2 storage, categories, seasonal logic)
└── docs/                   # Documentation and screenshots directory
```

---

## Getting Started

### Prerequisites

- Node.js 20.9.0 or later
- npm, yarn, pnpm, or bun

### Local Development

1. **Clone the repository**:
   ```bash
   git clone https://github.com/grailsocietyph/grailSociety.git
   cd grailSociety
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Configure environment variables**:
   Create a `.env.local` file in the root directory with the following variables:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=https://your-supabase-project.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
   CLOUDFLARE_R2_ENDPOINT=https://your-account-id.r2.cloudflarestorage.com
   CLOUDFLARE_R2_ACCESS_KEY_ID=your-r2-access-key-id
   CLOUDFLARE_R2_SECRET_ACCESS_KEY=your-r2-secret-access-key
   CLOUDFLARE_R2_BUCKET_NAME=your-bucket-name
   CLOUDFLARE_R2_PUBLIC_URL=https://pub-your-subdomain.r2.dev
   ```

4. **Run the development server**:
   ```bash
   npm run dev
   ```

5. Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Available Scripts

In `package.json`, the following scripts are available:
- `npm run dev` — Starts the Next.js development server.
- `npm run build` — Creates an optimized production build.
- `npm run start` — Starts the production server.
- `npm run lint` — Runs ESLint static analysis.
