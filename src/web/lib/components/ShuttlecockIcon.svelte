<script lang="ts">
  interface Props {
    size?: number;
    class?: string;
  }

  let { size = 22, class: className = '' }: Props = $props();
</script>

<svg
  viewBox="0 0 24 24"
  width={size}
  height={size}
  fill="none"
  aria-hidden="true"
  class={className}
>
  <path
    d="M5 17.5C5 15.843 6.343 14.5 8 14.5H9.5V16C9.5 17.657 8.157 19 6.5 19C5.672 19 5 18.328 5 17.5Z"
    fill="currentColor"
  />
  <path
    d="M9.5 14.5L15.5 5L19 8.5L9.5 14.5Z"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linejoin="round"
  />
  <path
    d="M9.5 14.5L13 4.5M9.5 14.5L19.5 11"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
  />
</svg>
