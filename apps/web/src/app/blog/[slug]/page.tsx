import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { prisma } from '@accszone/database';
import { BlogContent } from '@/components/blog-content';
import { LocalTime } from '@/components/local-time';
import { fmt, LOCALE_META, ogLocale, seoAlternates } from '@/i18n/config';
import { getI18n } from '@/i18n/server';
import { getSiteConfig, getSiteUrl } from '@/lib/site';

const getPost = cache((slug: string) =>
  prisma.blogPost.findFirst({
    where: { slug, isPublished: true },
    select: { id: true, slug: true, title: true, excerpt: true, content: true, coverUrl: true, views: true, createdAt: true, updatedAt: true, category: { select: { name: true, slug: true } } },
  }),
);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const [post, { locale }] = await Promise.all([getPost((await params).slug), getI18n()]);
  if (!post) return {};
  return {
    title: post.title,
    description: post.excerpt ?? undefined,
    alternates: seoAlternates(`/blog/${post.slug}`, locale),
    openGraph: { type: 'article', locale: ogLocale(locale), title: post.title, description: post.excerpt ?? undefined, images: post.coverUrl ? [post.coverUrl] : undefined },
  };
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const post = await getPost((await params).slug);
  if (!post) notFound();
  const [{ d, locale }, { name: siteName }, base] = await Promise.all([getI18n(), getSiteConfig(), getSiteUrl()]);
  // Dữ liệu có cấu trúc (schema.org BlogPosting) để Google hiểu bài viết: tiêu đề, ảnh, ngày đăng, ngôn ngữ
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.excerpt ?? undefined,
    image: post.coverUrl ? [post.coverUrl] : undefined,
    datePublished: post.createdAt.toISOString(),
    dateModified: post.updatedAt.toISOString(),
    inLanguage: LOCALE_META[locale].htmlLang,
    mainEntityOfPage: `${base}/blog/${post.slug}`,
    author: { '@type': 'Organization', name: siteName, url: base },
    publisher: { '@type': 'Organization', name: siteName, url: base },
  };
  // Đếm lượt xem (không cần chính xác tuyệt đối, lỗi cũng không chặn trang)
  await prisma.blogPost.update({ where: { id: post.id }, data: { views: { increment: 1 } }, select: { id: true } }).catch(() => null);

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <Link href="/blog" className="text-sm text-zinc-500 hover:underline">{d.blog.back}</Link>
      <header className="space-y-2">
        <p className="text-xs text-zinc-400">
          {post.category && <Link href={`/blog?category=${post.category.slug}`} className="mr-2 font-medium text-blue-600">{post.category.name}</Link>}
          <LocalTime value={post.createdAt} /> · {fmt(d.blog.views, { n: (post.views + 1).toLocaleString('en-US') })}
        </p>
        <h1 className="text-3xl font-bold text-zinc-900">{post.title}</h1>
        {post.excerpt && <p className="text-lg text-zinc-500">{post.excerpt}</p>}
      </header>
      {post.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- ảnh do admin dán link ngoài
        <img src={post.coverUrl} alt={post.title} width={1200} height={630} className="w-full rounded-xl object-cover" />
      )}
      <div className="card"><BlogContent text={post.content} /></div>
    </article>
  );
}
