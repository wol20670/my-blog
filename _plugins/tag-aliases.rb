# frozen_string_literal: true

# 없앤 태그 주소(/tags/옛이름/)를 합쳐진 태그 페이지로 넘긴다. 목록은 _data/tag_aliases.yml
class TagAliases < Jekyll::Generator
  safe true

  def generate(site)
    (site.data['tag_aliases'] || {}).each do |tag, olds|
      target = "#{site.config['baseurl']}/tags/#{tag}/"
      olds.each do |old|
        next if site.tags.key?(old)

        page = Jekyll::PageWithoutAFile.new(site, site.source, "tags/#{old}", 'index.html')
        page.content = <<~HTML
          <!DOCTYPE html>
          <html lang="ko">
          <head>
          <meta charset="utf-8">
          <title>#{old} → #{tag}</title>
          <link rel="canonical" href="#{site.config['url']}#{target}">
          <meta name="robots" content="noindex">
          <meta http-equiv="refresh" content="0; url=#{target}">
          </head>
          <body><a href="#{target}">#{tag} 태그로 이동</a></body>
          </html>
        HTML
        page.data.merge!('layout' => nil, 'sitemap' => false)
        site.pages << page
      end
    end
  end
end
