# frozen_string_literal: true

# 홈 글 목록의 대표 아이콘을 빌드할 때 정해 post.room_icon 에 넣는다.
#   1. front matter 의 icon (예: icon: performance)
#   2. 글의 태그 중 assets/room/tag-(이름).webp 가 있는 것. BROAD 는 뒤로 미룬다
#   3. 후보가 여럿이면 직전 글과 다른 것을 먼저 쓰고, 하나뿐이면 겹쳐도 쓴다
# 오래된 글부터 정하므로 새 글을 올려도 이미 있던 글의 아이콘은 바뀌지 않는다.
class PostIcons < Jekyll::Generator
  safe true

  # 여러 주제의 글에 두루 붙어서 내용을 잘 알려 주지 못하는 태그
  BROAD = %w[spring java].freeze

  def generate(site)
    icons = site.static_files.filter_map { |file| file.relative_path[%r{\A/assets/room/tag-(.+)\.webp\z}, 1] }
    # 홈과 같은 순서로 본다: 숨긴 글은 빼고, 고정글은 맨 위(가장 나중)에 둔다
    pinned, others = site.posts.docs.partition { |post| post.data['pin'] == true }
    others.reject! { |post| post.data['hidden'] == true }

    last = nil
    (others + pinned).each { |post| last = post.data['room_icon'] = pick(post, icons, last) }
  end

  private

  def pick(post, icons, last)
    icon = post.data['icon']
    return icon if icons.include?(icon)

    Jekyll.logger.warn 'Post icons:', "#{post.relative_path}: '#{icon}' 그림이 없어 태그로 정한다" if icon

    tags = post.data['tags'].map { |tag| Jekyll::Utils.slugify(tag) } & icons
    tags = (tags - BROAD) + (tags & BROAD)
    tags.find { |tag| tag != last } || tags.first
  end
end
