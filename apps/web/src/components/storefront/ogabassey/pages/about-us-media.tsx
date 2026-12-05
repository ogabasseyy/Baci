import Image from 'next/image';
import { isValidHttpUrl } from '@/lib/storefront-trust/is-valid-http-url';
import type { MerchantAboutPage } from '@/types/about-page';
import './about-us-media.css';

const ikejaOfficeGallery = [
  {
    src: 'https://cdn.ogabassey.com/core-assets/storefront/ogabassey/ikeja-team-talk-2023-0ecb9bf2bb93.webp',
    alt: 'An Ogabassey team member speaking during the office gathering',
    width: 900,
    height: 601,
  },
  {
    src: 'https://cdn.ogabassey.com/core-assets/storefront/ogabassey/ikeja-team-meeting-2023-4966e9cc43f8.webp',
    alt: 'The Ogabassey team seated together at the Ikeja office',
    width: 900,
    height: 600,
  },
  {
    src: 'https://cdn.ogabassey.com/core-assets/storefront/ogabassey/ikeja-team-group-2023-ea662be1d4b5.webp',
    alt: 'The Ogabassey team posing together in the office',
    width: 900,
    height: 600,
  },
];

export function AboutUsMedia({
  content,
  isOgabassey,
}: {
  content: MerchantAboutPage;
  isOgabassey: boolean;
}) {
  const {
    founder_name,
    founder_image,
    founder_bio,
    founded_year,
    team,
    gallery,
  } = content;
  const showIkejaGallery = isOgabassey && !gallery?.length;
  const galleryPhotos = showIkejaGallery
    ? ikejaOfficeGallery
    : gallery?.map((src, index) => ({
        src,
        alt: `Gallery photo ${index + 1}`,
        width: 600,
        height: 450,
      }));

  return (
    <>
      {founder_name && (
        <section
          className="oga-about-media"
          aria-labelledby="oga-about-founder"
        >
          <h2 id="oga-about-founder">Meet the Founder</h2>
          <div className="oga-about-founder-card">
            {founder_image && (
              <Image
                src={founder_image}
                alt={founder_name}
                width={200}
                height={200}
                loading="lazy"
              />
            )}
            <div>
              <h3>{founder_name}</h3>
              {founded_year && (
                <p className="oga-about-media-detail">
                  Founded in {founded_year}
                </p>
              )}
              {founder_bio && <p className="oga-about-copy">{founder_bio}</p>}
            </div>
          </div>
        </section>
      )}

      {!!team?.length && (
        <section className="oga-about-media" aria-labelledby="oga-about-team">
          <h2 id="oga-about-team">Our Team</h2>
          <ul className="oga-about-media-grid oga-about-team">
            {team.map((member) => {
              const linkedin = member.social_links?.linkedin;
              return (
                <li key={member.name}>
                  {member.image && (
                    <Image
                      src={member.image}
                      alt={member.name}
                      width={144}
                      height={144}
                      loading="lazy"
                    />
                  )}
                  <h3>{member.name}</h3>
                  <p className="oga-about-media-detail">{member.role}</p>
                  {member.bio && <p className="oga-about-copy">{member.bio}</p>}
                  {linkedin && isValidHttpUrl(linkedin) && (
                    <a
                      href={linkedin}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`LinkedIn profile for ${member.name}`}
                    >
                      LinkedIn
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {!!galleryPhotos?.length && (
        <section
          className="oga-about-media"
          aria-labelledby="oga-about-gallery"
        >
          <h2 id="oga-about-gallery">
            {showIkejaGallery ? 'Inside our Ikeja office' : 'Gallery'}
          </h2>
          <ul
            className="oga-about-media-grid oga-about-gallery"
            data-ikeja={showIkejaGallery}
          >
            {galleryPhotos.map((photo) => (
              <li key={photo.src}>
                <Image
                  src={photo.src}
                  unoptimized={showIkejaGallery}
                  alt={photo.alt}
                  width={photo.width}
                  height={photo.height}
                  sizes="(max-width: 767px) 100vw, (max-width: 1400px) 33vw, 440px"
                  loading="lazy"
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
