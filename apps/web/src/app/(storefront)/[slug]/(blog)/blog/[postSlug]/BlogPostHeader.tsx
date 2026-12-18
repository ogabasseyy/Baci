import { Calendar, Clock, User } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { asRoute } from '@/lib/routes';

export interface BlogPostHeaderProps {
  author_bio?: string | null;
  author_name?: string | null;
  author_title?: string | null;
  authorHref?: string | null;
  category?: string | null;
  locale?: string;
  published_at?: string | null;
  reading_time_minutes?: number | null;
  title: string;
  summary?: string | null;
}

export function BlogPostHeader({
  author_bio,
  author_name,
  author_title,
  authorHref,
  category,
  locale,
  published_at,
  reading_time_minutes,
  title,
  summary,
}: BlogPostHeaderProps) {
  const resolvedLocale = locale?.trim() || undefined;

  const answer = summary?.trim();
  const showAnswer = answer && answer.length <= 240 && !/[<>{}]/.test(answer);

  return (
    <header className="mb-8">
      {category && (
        <Badge variant="secondary" className="mb-4">
          {category}
        </Badge>
      )}
      <h1
        className="mb-4 text-3xl font-bold md:text-4xl"
        data-cwv-lcp-copy="blog-post"
      >
        {title}
      </h1>
      {showAnswer && (
        <p className="mb-4 text-base leading-relaxed text-foreground">
          {answer}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
        {author_name && (
          <div className="flex items-center gap-2">
            <User className="size-4" />
            {authorHref ? (
              <Link
                href={asRoute(authorHref)}
                prefetch={false}
                className="font-medium text-foreground hover:underline"
              >
                {author_name}
              </Link>
            ) : (
              <span>{author_name}</span>
            )}
            {author_title && <span className="text-xs">({author_title})</span>}
          </div>
        )}
        {published_at && (
          <div className="flex items-center gap-2">
            <Calendar className="size-4" />
            <time dateTime={published_at}>
              {new Date(published_at).toLocaleDateString(resolvedLocale, {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </time>
          </div>
        )}
        {reading_time_minutes && (
          <div className="flex items-center gap-2">
            <Clock className="size-4" />
            <span>{reading_time_minutes} min read</span>
          </div>
        )}
      </div>

      {author_name &&
        author_bio &&
        (showAnswer ? (
          <details className="mt-3 text-sm text-muted-foreground">
            <summary className="cursor-pointer py-2 font-medium">
              About the author
            </summary>
            <p>{author_bio}</p>
          </details>
        ) : (
          <div className="mt-4 rounded-lg bg-muted p-4">
            <p className="text-sm text-muted-foreground">{author_bio}</p>
          </div>
        ))}
    </header>
  );
}
