import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { Box, Paper, Stack, Typography } from '@mui/material';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useMemo } from 'react';
import { mdRadius, mdSurface } from '../theme';

/** Directory README.md card rendered below file listings. */
export default function ReadmePanel({ content, title }: { content: string; title: string }) {
  const html = useMemo(() => {
    const rendered = marked.parse(content, { async: false }) as string;
    return DOMPurify.sanitize(rendered, { USE_PROFILES: { html: true } });
  }, [content]);

  return (
    <Paper
      component="section"
      aria-label={title}
      sx={{
        mt: 3,
        p: { xs: 2, sm: 3 },
        borderRadius: mdRadius.card,
        bgcolor: mdSurface.card,
        border: '1px solid var(--md-sys-color-outline-variant)',
      }}
    >
      <Stack direction="row" spacing={1} sx={{ mb: 1.5, alignItems: 'center' }}>
        <DescriptionOutlinedIcon fontSize="small" color="primary" />
        <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
      </Stack>
      <Box className="md-body" dangerouslySetInnerHTML={{ __html: html }} />
    </Paper>
  );
}
